const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting


// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/nasabah', require('./routes/nasabah'));
app.use('/api/investor', require('./routes/investor'));
app.use('/api/project', require('./routes/project'));
app.use('/api/cicilan', require('./routes/cicilan'));
app.use('/api/pembayaran', require('./routes/pembayaran'));
app.use('/api/funding', require('./routes/funding'));
app.use('/api/pengajuan', require('./routes/pengajuan'));
app.use('/api', require('./routes/payment'));
app.use('/api', require('./routes/balance'));



// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ 
    error: 'Something went wrong!',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
