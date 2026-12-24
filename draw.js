const crypto = require('crypto');

const ADMIN_PHONE = '09525675234';

function json(res, status, data, extraHeaders = {}) {
  res.statusCode = status;

  Object.entries(extraHeaders).forEach(([key, value]) => {
    res.setHeader(key, value);
  });

  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizePhone(phone) {
  let p = String(phone || '')
    .replace(/\D/g, '');

  if (p.startsWith('63')) {
    p = '0' + p.slice(2);
  }

  return p;
}

function validPhilippineMobile(phone) {
  return /^09\d{9}$/.test(phone);
}

async function redis(command) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    throw new Error(
      'Redis is not configured. Add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel.'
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

  if (!response.ok) {
    throw new Error(
      `Redis error: ${response.status}`
    );
  }

  return response.json();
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

module.exports = async function handler(req, res) {

  if (req.method !== 'POST') {
    return json(res, 405, {
      ok: false,
      error: 'Method not allowed.'
    });
  }

  try {

    const {
      name,
      phone,
      ampao
    } = req.body || {};

    const participantName =
      String(name || '')
        .trim()
        .replace(/\s+/g, ' ');

    const participantPhone =
      normalizePhone(phone);

    const selectedAmpao =
      Number(ampao);

    /* ================================
       VALIDATION
    ================================= */

    if (
      participantName.length < 2 ||
      participantName.length > 80
    ) {
      return json(res, 400, {
        ok: false,
        error: 'Please enter a valid name.'
      });
    }

    if (!validPhilippineMobile(participantPhone)) {
      return json(res, 400, {
        ok: false,
        error:
          'Please enter a valid Philippine GCash mobile number.'
      });
    }

    if (
      !Number.isInteger(selectedAmpao) ||
      selectedAmpao < 1 ||
      selectedAmpao > 20
    ) {
      return json(res, 400, {
        ok: false,
        error: 'Invalid ampao selection.'
      });
    }

    /* ================================
       UNIQUE PLAYER KEY
       
       GCash number is the identity.
    ================================= */

    const playerKey =
      `player:${participantPhone}`;

    const nameKey =
      `player-name:${normalizeName(participantName)}`;

    /*
     * We first reserve the phone number.
     *
     * NX = only create if it doesn't exist.
     *
     * This is the important part that prevents
     * two simultaneous requests from both winning.
     */

    const reservation =
      await redis([
        'SET',
        playerKey,
        JSON.stringify({
          status: 'drawing',
          name: participantName,
          phone: participantPhone,
          createdAt: new Date().toISOString()
        }),
        'NX'
      ]);

    if (reservation.result !== 'OK') {

      return json(res, 409, {
        ok: false,
        error:
          'This GCash number has already used its one attempt.'
      });

    }

    /*
     * Also reserve the name.
     *
     * This prevents the same name from being
     * reused with a different number accidentally.
     */

    const nameReservation =
      await redis([
        'SET',
        nameKey,
        participantPhone,
        'NX'
      ]);

    if (nameReservation.result !== 'OK') {

      /*
       * Release phone reservation because
       * this player cannot proceed.
       */

      await redis([
        'DEL',
        playerKey
      ]);

      return json(res, 409, {
        ok: false,
        error:
          'This name has already participated.'
      });

    }

    /* ================================
       DRAW PRIZE
    ================================= */

    const prize =
      generatePrize();

    const result = {
      status: 'won',
      name: participantName,
      phone: participantPhone,
      ampao: selectedAmpao,
      prize,
      cashout: {
        status: 'not_submitted'
      },
      createdAt:
        new Date().toISOString()
    };

    /*
     * Store the final result.
     *
     * 1 year expiration.
     */

    await redis([
      'SET',
      playerKey,
      JSON.stringify(result),
      'EX',
      31536000
    ]);

    /*
     * Store a lookup by the generated player ID.
     */

    const playerId =
      crypto.randomUUID();

    await redis([
      'SET',
      `player-id:${playerId}`,
      participantPhone,
      'EX',
      31536000
    ]);

    /*
     * HttpOnly cookie prevents normal JavaScript
     * from changing the player ID.
     */

    const cookie =
      `player_id=${playerId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;

    return json(
      res,
      200,
      {
        ok: true,
        name: participantName,
        prize,
        ampao: selectedAmpao
      },
      {
        'Set-Cookie': cookie
      }
    );

  } catch (error) {

    console.error(error);

    return json(res, 500, {
      ok: false,
      error:
        'Something went wrong. Please try again.'
    });

  }
};
