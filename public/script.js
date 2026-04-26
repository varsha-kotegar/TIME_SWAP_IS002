// ==========================================
// CONFIGURATION & STATE
// ==========================================
const API_URL = 'http://localhost:3000';
let currentUser = JSON.parse(localStorage.getItem('timeswap_user'));
let authToken = localStorage.getItem('timeswap_token');
const socket = io(API_URL);

// ==========================================
// INITIALIZATION
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    updateNav();
    if (currentUser) {
        showPage('slots');
    } else {
        showPage('home');
    }
    
    // Set today's date in filter
    const today = new Date().toISOString().split('T')[0];
    document.getElementById('dateFilter').value = today;

    // Socket listeners
    socket.on('slotsUpdated', () => {
        if (document.getElementById('slots').classList.contains('active')) fetchSlots();
        if (document.getElementById('dashboard').classList.contains('active')) loadDashboard();
    });

    socket.on('notification', (data) => {
        if (currentUser && currentUser._id === data.userId) {
            showToast(data.message, 'success');
            if (document.getElementById('dashboard').classList.contains('active')) loadDashboard();
        }
    });
});

// ==========================================
// NAVIGATION & UI LOGIC
// ==========================================
function showPage(pageId) {
    document.querySelectorAll('.page').forEach(page => page.classList.remove('active'));
    document.getElementById(pageId).classList.add('active');

    if (pageId === 'slots') fetchSlots();
    if (pageId === 'dashboard') loadDashboard();
}

function updateNav() {
    if (currentUser) {
        document.getElementById('auth-link').style.display = 'none';
        document.getElementById('logout-link').style.display = 'block';
        document.getElementById('dashboard-link').style.display = 'block';
        if (currentUser.isAdmin) {
            document.getElementById('admin-link').style.display = 'block';
        } else {
            document.getElementById('admin-link').style.display = 'none';
        }
    } else {
        document.getElementById('auth-link').style.display = 'block';
        document.getElementById('logout-link').style.display = 'none';
        document.getElementById('dashboard-link').style.display = 'none';
        document.getElementById('admin-link').style.display = 'none';
    }
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// ==========================================
// AUTHENTICATION LOGIC
// ==========================================
async function handleRegister(e) {
    e.preventDefault();
    const name = document.getElementById('regName').value;
    const email = document.getElementById('regEmail').value;
    const password = document.getElementById('regPassword').value;

    try {
        const res = await fetch(`${API_URL}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, password })
        });
        const data = await res.json();
        if (res.ok) {
            showToast('Registration successful! Please login.', 'success');
            document.getElementById('registerForm').reset();
        } else {
            showToast(data.message || 'Error registering', 'error');
        }
    } catch (error) {
        showToast('Server error during registration', 'error');
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;

    try {
        const res = await fetch(`${API_URL}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const data = await res.json();

        if (res.ok) {
            currentUser = data.user;
            authToken = data.token;
            localStorage.setItem('timeswap_user', JSON.stringify(currentUser));
            localStorage.setItem('timeswap_token', authToken);
            updateNav();
            document.getElementById('loginForm').reset();
            showPage('slots'); 
            showToast('Logged in successfully', 'success');
        } else {
            showToast(data.message || 'Invalid credentials', 'error');
        }
    } catch (error) {
        showToast('Server error during login', 'error');
    }
}

function logout() {
    localStorage.removeItem('timeswap_user');
    localStorage.removeItem('timeswap_token');
    currentUser = null;
    authToken = null;
    updateNav();
    showPage('home');
    showToast('Logged out successfully', 'success');
}

function authHeaders() {
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`
    };
}

// ==========================================
// SLOT MANAGEMENT LOGIC
// ==========================================
async function fetchSlots() {
    try {
        const dateStr = document.getElementById('dateFilter').value;
        const query = dateStr ? `?date=${dateStr}` : '';
        const res = await fetch(`${API_URL}/slots${query}`);
        const slots = await res.json();
        const container = document.getElementById('slots-container');
        container.innerHTML = ''; 

        if (slots.length === 0) {
            container.innerHTML = '<p>No slots found for this date.</p>';
            return;
        }

        let hasAvailableSlots = false;

        slots.forEach(slot => {
            if (slot.status === 'available' || slot.status === 'released' || (slot.status === 'booked' && currentUser && (!slot.userId || slot.userId._id !== currentUser._id))) {
                hasAvailableSlots = true;
                const card = document.createElement('div');
                card.className = `card ${slot.status}`;

                let message = 'Standard available time slot.';
                let actionBtn = `<button class="btn primary" onclick="bookSlot('${slot._id}')">Book Now</button>`;
                
                if (slot.status === 'released') {
                    message = 'Someone freed up this slot. Claim it quickly!';
                } else if (slot.status === 'booked') {
                    message = `Currently booked by ${slot.userId.name}. You can join the waitlist.`;
                    const isWaitlisted = currentUser && slot.waitlist.some(u => u._id === currentUser._id);
                    actionBtn = isWaitlisted 
                        ? `<button class="btn secondary" disabled>Waitlisted</button>` 
                        : `<button class="btn warning" onclick="bookSlot('${slot._id}')">Join Waitlist</button>`;
                }

                card.innerHTML = `
                    <h3>📅 ${slot.date} | 🕒 ${slot.time}</h3>
                    <span class="status-badge status-${slot.status}">${slot.status}</span>
                    <p>${message}</p>
                    ${actionBtn}
                `;
                container.appendChild(card);
            }
        });

        if (!hasAvailableSlots) {
            container.innerHTML = '<p>You have already booked all available slots, or there are none currently.</p>';
        }
    } catch (error) {
        document.getElementById('slots-container').innerHTML = '<p style="color:red">Failed to connect to server.</p>';
    }
}

async function loadDashboard() {
    if (!currentUser) {
        showToast('Please login to view your dashboard', 'error');
        showPage('login');
        return;
    }

    document.getElementById('userNameDisplay').innerText = currentUser.name;

    try {
        const res = await fetch(`${API_URL}/slots`);
        const slots = await res.json();
        const container = document.getElementById('my-slots-container');
        container.innerHTML = '';

        const myBookedSlots = slots.filter(slot => slot.userId && slot.userId._id === currentUser._id && slot.status === 'booked');
        const myWaitlistedSlots = slots.filter(slot => slot.waitlist.some(u => u._id === currentUser._id));

        if (myBookedSlots.length === 0 && myWaitlistedSlots.length === 0) {
            container.innerHTML = '<p>You have no upcoming appointments or waitlisted slots.</p>';
            return;
        }

        myBookedSlots.forEach(slot => {
            const card = document.createElement('div');
            card.className = 'card booked';
            card.innerHTML = `
                <h3>📅 ${slot.date} | 🕒 ${slot.time}</h3>
                <span class="status-badge status-booked">Booked by You</span>
                <p>If you cannot make it to this appointment, please release it so others can use it.</p>
                <button class="btn danger" onclick="releaseSlot('${slot._id}')">Release Slot</button>
            `;
            container.appendChild(card);
        });

        myWaitlistedSlots.forEach(slot => {
            const card = document.createElement('div');
            card.className = 'card released'; // Reuse styling
            card.innerHTML = `
                <h3>📅 ${slot.date} | 🕒 ${slot.time}</h3>
                <span class="status-badge status-released">Waitlisted</span>
                <p>You are on the waitlist. You will automatically claim this if it gets released.</p>
                <button class="btn warning" onclick="leaveWaitlist('${slot._id}')">Leave Waitlist</button>
            `;
            container.appendChild(card);
        });

    } catch (error) {
        showToast('Error loading dashboard', 'error');
    }
}

async function bookSlot(slotId) {
    if (!currentUser) {
        showToast('You must be logged in to book a slot.', 'error');
        showPage('login');
        return;
    }

    try {
        const res = await fetch(`${API_URL}/book`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ slotId })
        });
        const data = await res.json();

        if (res.ok) {
            showToast(data.waitlisted ? 'Added to waitlist!' : 'Slot booked successfully!', 'success');
            fetchSlots();
        } else {
            showToast(data.message || 'Failed to book slot', 'error');
        }
    } catch (error) {
        showToast('Server error while booking', 'error');
    }
}

async function releaseSlot(slotId) {
    if (!confirm("Are you sure you want to release this slot?")) return;

    try {
        const res = await fetch(`${API_URL}/release`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ slotId })
        });
        const data = await res.json();

        if (res.ok) {
            showToast('Slot released successfully!', 'success');
            loadDashboard(); 
        } else {
            showToast(data.message || 'Failed to release slot', 'error');
        }
    } catch (error) {
        showToast('Server error while releasing', 'error');
    }
}

async function leaveWaitlist(slotId) {
    try {
        const res = await fetch(`${API_URL}/waitlist/leave`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ slotId })
        });
        const data = await res.json();

        if (res.ok) {
            showToast('Left waitlist successfully!', 'success');
            loadDashboard(); 
        } else {
            showToast(data.message || 'Failed to leave waitlist', 'error');
        }
    } catch (error) {
        showToast('Server error while leaving waitlist', 'error');
    }
}

// ==========================================
// ADMIN LOGIC
// ==========================================
async function seedDatabase() {
    const msgElement = document.getElementById('admin-message');
    msgElement.innerText = 'Seeding database...';
    msgElement.style.color = 'black';

    try {
        const res = await fetch(`${API_URL}/admin/seed`, { 
            method: 'POST',
            headers: authHeaders()
        });
        const data = await res.json();

        if (res.ok) {
            msgElement.innerText = '✅ ' + data.message;
            msgElement.style.color = 'green';
            showToast(data.message, 'success');
        } else {
            msgElement.innerText = '❌ ' + (data.message || 'Failed to seed database.');
            msgElement.style.color = 'red';
        }
    } catch (error) {
        msgElement.innerText = '❌ Error: Could not connect to server.';
        msgElement.style.color = 'red';
    }
}
