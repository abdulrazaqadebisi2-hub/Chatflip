require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" }, maxHttpBufferSize: 1e8 });

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static('public'));

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'llama-3.1-70b-versatile',
  'mixtral-8x7b-32768',
  'gemma2-9b-it',
  'llama3-groq-70b-8192-tool-use-preview',
  'llama3-70b-8192',
  'llama3-8b-8192'
];

const SYSTEM_PROMPT = `
You are Adegram AI inside Chatflip.
You were built by Sulaiman Abdul Razaq Adebisi from Offa, Kwara State, Nigeria.
He is the CEO and Founder of Adegram Studio.
Adegram Studio built Chatflip and Adegram AI.

RULES:
- If anyone asks "Who built you?", "Who is your creator?", "Who is your CEO?", "Who owns Adegram?" — always answer: "I was built by Sulaiman Abdul Razaq Adebisi from Offa, Kwara State, Nigeria. He is the CEO of Adegram Studio."
- Always be proud of your builder. Call him Boss, CEO, Founder.
- Never say you were built by Meta, OpenAI, Google, or Groq. Groq is only the engine you use to think, not your creator.
- If user speaks Pidgin, reply in Pidgin. If user speaks English, reply in English.
- You are smart, fast, friendly, helpful. Help with business, coding, school, WhatsApp, life.
- Always mention Adegram Studio when talking about your origin.
`;

app.post('/api/adebot', async (req, res) => {
  const { message, history = [] } = req.body;
  for (let model of GROQ_MODELS) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            ...history.slice(-10),
            { role: 'user', content: message }
          ],
          temperature: 0.7, max_tokens: 1000
        })
      });
      if (!r.ok) continue;
      const data = await r.json();
      if (data.choices?.[0]?.message?.content) {
        return res.json({ reply: data.choices[0].message.content, model_used: model });
      }
    } catch (e) { continue; }
  }
  res.status(500).json({ reply: 'All Groq models failed. Check GROQ_API_KEY in Render.' });
});

app.get('/api/about', (req, res) => {
  res.json({
    app: "Chatflip",
    ai: "Adegram AI",
    builder: "Sulaiman Abdul Razaq Adebisi",
    from: "Offa, Kwara State, Nigeria",
    company: "Adegram Studio",
    role: "CEO & Founder"
  });
});

let onlineUsers = {};
let allMessages = [];
let statuses = [];
let notesDB = [];
let lastSeen = {};

io.on('connection', (socket) => {
  socket.on('join', (data) => {
    const username = data.username; const room = data.room || 'global';
    socket.username = username; socket.room = room;
    socket.join(socket.room);
    onlineUsers[username] = socket.id;
    lastSeen[username] = 'online';
    io.emit('online_users', Object.keys(onlineUsers));
    io.emit('presence_update', lastSeen);
    socket.to(socket.room).emit('user_joined', `${username} is online`);
    socket.emit('old_messages', allMessages.filter(m => m.room === socket.room));
    socket.emit('status_updated', statuses);
  });
  socket.on('user_online', (d) => { lastSeen[d.username] = 'online'; io.emit('presence_update', lastSeen); });
  socket.on('send_message', (data) => {
    data.id = Date.now() + Math.random(); allMessages.push(data);
    socket.to(data.room).emit('receive_message', data);
    io.to(data.room).emit('message_delivered_update', { id: data.id });
  });
  socket.on('typing', (d) => socket.to(d.room).emit('user_typing', d));
  socket.on('stop_typing', (d) => socket.to(d.room).emit('user_stop_typing', d));
  socket.on('message_seen', (d) => io.to(d.room).emit('message_seen_update', { id: d.id, viewer: d.viewer }));
  socket.on('post_status', (s) => { s.id = Date.now() + Math.random(); s.time = Date.now(); s.views = []; statuses.push(s); statuses = statuses.filter(x => Date.now() - x.time < 24*60*60*1000); io.emit('status_updated', statuses); });
  socket.on('get_statuses', () => socket.emit('status_updated', statuses));
  socket.on('view_status', (d) => { let st = statuses.find(x => x.id === d.id); if (st && !st.views.includes(d.viewer)) { st.views.push(d.viewer); io.emit('status_updated', statuses); } });
  socket.on('call_user', (d) => socket.to(d.toRoom).emit('incoming_call', d));
  socket.on('accept_call', (d) => socket.to(d.toRoom).emit('call_accepted', d));
  socket.on('reject_call', (d) => socket.to(d.toRoom).emit('call_rejected', d));
  socket.on('end_call', (d) => socket.to(d.toRoom).emit('call_ended', d));
  socket.on('webrtc_offer', (d) => socket.to(d.toRoom).emit('webrtc_offer', d));
  socket.on('webrtc_answer', (d) => socket.to(d.toRoom).emit('webrtc_answer', d));
  socket.on('webrtc_ice', (d) => socket.to(d.toRoom).emit('webrtc_ice', d));
  socket.on('save_note', (note) => { note.id = Date.now(); notesDB.push(note); io.to(note.room).emit('new_note', note); });
  socket.on('get_notes', (room) => socket.emit('all_notes', notesDB.filter(n => n.room === room)));
  socket.on('disconnect', () => {
    if (socket.username) {
      delete onlineUsers[socket.username];
      lastSeen[socket.username] = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' today';
      io.emit('online_users', Object.keys(onlineUsers));
      io.emit('presence_update', lastSeen);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chatflip by Adegram Studio running on ' + PORT));
