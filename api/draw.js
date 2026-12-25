const crypto = require('crypto');

function sendJSON(res, status, data) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(data));
}

function normalizePhone(phone) {
  let value = String(phone || '').replace(/\D/g, '');

  if (value.startsWith('63')) {
    value = '0' + value.substring(2);
  }

  return value;
}

function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function validPhone(phone) {
  return /^09\d{9}$/.test(phone);
}

async function redis(command) {

  const url =
  process.env.UPSTASH_REDIS_REST_URL ||
  process.env.KV_REST_API_URL;

  const token =
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    throw new Error(
      'Redis is not configured. Check your Vercel environment variables.'
    );
  }

  const response = await fetch(url, {
    method: 'POST',

    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },

    body: JSON.stringify(command)
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `Redis error ${response.status}: ${text}`
    );
  }

  return JSON.parse(text);
}

function generatePrize() {

  const roll = crypto.randomInt(0, 100);

  if (roll === 0) {
    return 100;
  }

  if (roll <= 30) {
    return 50;
  }

  if (roll <= 60) {
    return 20;
  }

  return 10;
}

// SMS alert to the organizer. A failure here never blocks the player's draw.
async function notifyOrganizer(name, prize, phone) {
  const apikey = process.env.SEMAPHORE_API_KEY;
  const number = process.env.NOTIFY_NUMBER;

  if (!apikey || !number) {
    console.error('SMS skipped: set SEMAPHORE_API_KEY and NOTIFY_NUMBER.');
    return;
  }

  const params = new URLSearchParams({
    apikey,
    number,
    message: `Ampao opened\nName: ${name}\nWon: PHP ${prize}\nGCash: ${phone}`
  });

  if (process.env.SEMAPHORE_SENDER_NAME) {
    params.set('sendername', process.env.SEMAPHORE_SENDER_NAME);
  }

  try {
    const response = await fetch('https://api.semaphore.co/api/v4/messages', {
      method: 'POST',
      body: params,
      signal: AbortSignal.timeout(3000)
    });

    console.log('SMS RESPONSE:', response.status, await response.text());
  } catch (error) {
    console.error('SMS ERROR:', error);
  }
}

module.exports = async function handler(req, res) {

  /*
   * Only POST is allowed.
   */

  if (req.method !== 'POST') {

    return sendJSON(res, 405, {
      ok: false,
      error: 'Only POST requests are allowed.'
    });

  }

  try {

    const body = req.body || {};

    const name = normalizeName(body.name);
    const phone = normalizePhone(body.phone);
    const ampao = Number(body.ampao);

    /*
     * VALIDATE NAME
     */

    if (name.length < 2 || name.length > 80) {

      return sendJSON(res, 400, {
        ok: false,
        error: 'Please enter a valid name.'
      });

    }

    /*
     * VALIDATE GCASH NUMBER
     */

    if (!validPhone(phone)) {

      return sendJSON(res, 400, {
        ok: false,
        error: 'Please enter a valid Philippine mobile number.'
      });

    }

    /*
     * VALIDATE AMPAO
     */

    if (
      !Number.isInteger(ampao) ||
      ampao < 1 ||
      ampao > 20
    ) {

      return sendJSON(res, 400, {
        ok: false,
        error: 'Invalid ampao selection.'
      });

    }

    /*
     * UNIQUE PLAYER KEY
     */

    const playerKey =
      `player:${phone}`;

    /*
     * ONE ATTEMPT ONLY
     *
     * NX means:
     * create this key only if it does not already exist.
     */

    const reservation = await redis([
      'SET',
      playerKey,

      JSON.stringify({
        status: 'drawing',
        name,
        phone,
        ampao
      }),

      'NX'
    ]);

    /*
     * Already exists = already played.
     */

    if (reservation.result !== 'OK') {

      return sendJSON(res, 409, {
        ok: false,
        error:
          'This GCash number has already used its one attempt.'
      });

    }

    /*
     * ALSO PREVENT SAME NAME
     */

    const nameKey =
      `player-name:${name.toLowerCase()}`;

    const nameReservation = await redis([
      'SET',
      nameKey,
      phone,
      'NX'
    ]);

    if (nameReservation.result !== 'OK') {

      /*
       * Remove phone reservation.
       */

      await redis([
        'DEL',
        playerKey
      ]);

      return sendJSON(res, 409, {
        ok: false,
        error:
          'This name has already participated.'
      });

    }

    /*
     * GENERATE PRIZE
     */

    const prize = generatePrize();

    /*
     * SAVE COMPLETE RESULT
     */

    const player = {

      status: 'won',

      name,

      phone,

      ampao,

      prize,

      cashout: {
        status: 'not_submitted'
      },

      createdAt:
        new Date().toISOString()

    };

    await redis([
      'SET',
      playerKey,
      JSON.stringify(player),
      'EX',
      31536000
    ]);

    await notifyOrganizer(name, prize, phone);

    /*
     * CREATE SESSION ID
     */

    const playerId =
      crypto.randomUUID();

    await redis([
      'SET',
      `player-id:${playerId}`,
      phone,
      'EX',
      31536000
    ]);

    /*
     * SESSION COOKIE
     */

    res.setHeader(
      'Set-Cookie',
      `player_id=${playerId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`
    );

    /*
     * SUCCESS
     */

    return sendJSON(res, 200, {

      ok: true,

      name,

      prize,

      ampao

    });

  } catch (error) {

    console.error(
      'DRAW ERROR:',
      error
    );

    return sendJSON(res, 500, {

      ok: false,

      error:
        error.message ||
        'Server error while processing the draw.'

    });

  }

};
