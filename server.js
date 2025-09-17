require('dotenv').config();
const express = require('express');
const Redis = require('ioredis');
const Twilio = require('twilio');
const { RateLimiterMemory } = require('rate-limiter-flexible');

const app = express();
app.use(express.json());

const redis = new Redis(process.env.REDIS_URL);
const twilio = Twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const OTP_TTL = parseInt(process.env.OTP_TTL || '300', 10);

const rateLimiter = new RateLimiterMemory({
  points: 3,
  duration: 60,
});

function generateOtp() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

app.post('/request-otp', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'phone required' });

    try { await rateLimiter.consume(phone); } 
    catch { return res.status(429).json({ error: 'Too many requests' }); }

    const otp = generateOtp();
    const key = `otp:${phone}`;
    await redis.set(key, otp, 'EX', OTP_TTL);

    await twilio.messages.create({
      body: `Your verification code is ${otp}. It expires in ${OTP_TTL / 60} minutes.`,
      from: process.env.TWILIO_FROM,
      to: phone,
    });

    res.json({ ok: true, message: 'OTP sent' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server error' });
  }
});

app.post('/verify-otp', async (req, res) => {
  const { phone, code } = req.body;
  if (!phone || !code) return res.status(400).json({ error: 'phone and code required' });

  const key = `otp:${phone}`;
  const stored = await redis.get(key);
  if (!stored) return res.status(400).json({ valid: false, reason: 'expired_or_missing' });

  if (stored === code) {
    await redis.del(key);
    return res.json({ valid: true });
  }
  return res.json({ valid: false });
});

app.listen(process.env.PORT, () =>
  console.log(`OTP bot running on port ${process.env.PORT}`)
);
