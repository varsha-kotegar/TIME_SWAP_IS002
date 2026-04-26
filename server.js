const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = 'supersecret_timeswap_key_123'; // In prod, use environment variable

// Database
mongoose.connect('mongodb://127.0.0.1:27017/timeswap')
  .then(() => console.log('✅ MongoDB Connected'))
  .catch(err => console.log('❌ MongoDB Connection Error:', err));

// Models
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  isAdmin: { type: Boolean, default: false }
});
const User = mongoose.model('User', userSchema);

const slotSchema = new mongoose.Schema({
  date: { type: String, required: true },
  time: { type: String, required: true },
  status: { type: String, enum: ['available', 'booked', 'released'], default: 'available' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  waitlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }]
});
const Slot = mongoose.model('Slot', slotSchema);

// Middleware
const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ message: 'Unauthorized' });
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    res.status(401).json({ message: 'Invalid token' });
  }
};

const authorizeAdmin = (req, res, next) => {
  if (!req.user || !req.user.isAdmin) return res.status(403).json({ message: 'Forbidden: Admin only' });
  next();
};

// Routes
app.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const existingUser = await User.findOne({ email });
    if (existingUser) return res.status(400).json({ message: 'User already exists' });
    
    const isFirstUser = (await User.countDocuments()) === 0;
    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({ name, email, password: hashedPassword, isAdmin: isFirstUser });
    await newUser.save();
    res.status(201).json({ message: 'Registration successful' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Invalid credentials' });
    
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });
    
    const token = jwt.sign({ userId: user._id, isAdmin: user.isAdmin }, JWT_SECRET, { expiresIn: '1d' });
    res.status(200).json({ message: 'Login successful', token, user: { _id: user._id, name: user.name, email: user.email, isAdmin: user.isAdmin } });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/slots', async (req, res) => {
  try {
    const { date } = req.query;
    let query = {};
    if (date) query.date = date;
    const slots = await Slot.find(query).populate('userId', 'name email').populate('waitlist', 'name');
    res.status(200).json(slots);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/book', authenticate, async (req, res) => {
  try {
    const { slotId } = req.body;
    const userId = req.user.userId;
    const slot = await Slot.findById(slotId);
    
    if (!slot) return res.status(404).json({ message: 'Slot not found' });
    
    // Check if slot is booked by someone else
    if (slot.status === 'booked' && String(slot.userId) !== String(userId)) {
        if (!slot.waitlist.includes(userId)) {
            slot.waitlist.push(userId);
            await slot.save();
            io.emit('slotsUpdated');
            return res.status(200).json({ message: 'Added to waitlist', waitlisted: true });
        } else {
            return res.status(400).json({ message: 'Already waitlisted' });
        }
    }
    
    if (slot.status === 'booked' && String(slot.userId) === String(userId)) {
        return res.status(400).json({ message: 'You already booked this slot' });
    }
    
    slot.status = 'booked';
    slot.userId = userId;
    slot.waitlist = slot.waitlist.filter(id => String(id) !== String(userId));
    await slot.save();
    
    io.emit('slotsUpdated');
    res.status(200).json({ message: 'Slot booked successfully', slot });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/release', authenticate, async (req, res) => {
  try {
    const { slotId } = req.body;
    const userId = req.user.userId;
    const slot = await Slot.findById(slotId);
    
    if (!slot) return res.status(404).json({ message: 'Slot not found' });
    if (String(slot.userId) !== String(userId)) {
        return res.status(403).json({ message: 'Unauthorized to release this slot' });
    }
    
    if (slot.waitlist.length > 0) {
        const nextUserId = slot.waitlist.shift();
        slot.userId = nextUserId;
        slot.status = 'booked';
        io.emit('notification', { 
            userId: String(nextUserId), 
            message: `A slot you waitlisted for (${slot.date} ${slot.time}) was automatically booked for you!` 
        });
    } else {
        slot.status = 'released';
        slot.userId = null;
    }
    
    await slot.save();
    io.emit('slotsUpdated');
    res.status(200).json({ message: 'Slot released successfully', slot });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Remove from waitlist
app.post('/waitlist/leave', authenticate, async (req, res) => {
    try {
        const { slotId } = req.body;
        const userId = req.user.userId;
        const slot = await Slot.findById(slotId);
        if (!slot) return res.status(404).json({ message: 'Slot not found' });
        
        slot.waitlist = slot.waitlist.filter(id => String(id) !== String(userId));
        await slot.save();
        io.emit('slotsUpdated');
        res.status(200).json({ message: 'Left waitlist successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/admin/seed', authenticate, authorizeAdmin, async (req, res) => {
  try {
    await Slot.deleteMany({});
    const slots = [];
    const times = [
        '09:00 AM', '10:00 AM', '11:00 AM', '01:00 PM', '02:00 PM', '03:00 PM', '04:00 PM', '05:00 PM'
    ];
    
    const today = new Date();
    for(let d=0; d<3; d++) {
        const currDate = new Date(today);
        currDate.setDate(currDate.getDate() + d);
        const dateStr = currDate.toISOString().split('T')[0];
        
        for (let t of times) {
            slots.push({ date: dateStr, time: t, status: 'available' });
        }
    }
    await Slot.insertMany(slots);
    io.emit('slotsUpdated');
    res.json({ message: 'Database seeded for 3 days!' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);
    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
    });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = 3000;
server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
