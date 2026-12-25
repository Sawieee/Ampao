function sendJSON(res, status, data) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(data));
}

module.exports = async function handler(req, res) {

  if (req.method !== 'POST') {
    return sendJSON(res, 405, {
        ok: false,
        error: 'Only POST requests are allowed.',
      version: 'cashout-v2'
      });
  }

  try {

    const redisUrl =
      process.env.UPSTASH_REDIS_REST_URL ||
      process.env.KV_REST_API_URL;

    const redisToken =
      process.env.UPSTASH_REDIS_REST_TOKEN ||
      process.env.KV_REST_API_TOKEN;

    if (!redisUrl || !redisToken) {
      return sendJSON(res, 500, {
          ok: false,
          error: 'Redis is not configured in Vercel.'
        });
    }


    // ==========================================
    // REDIS HELPER
    // ==========================================

    async function redis(command) {

      const controller =
        new AbortController();

      const timeout =
        setTimeout(() => {
          controller.abort();
        }, 4000);

      try {

        const response =
          await fetch(redisUrl, {
            method: 'POST',

            headers: {
              Authorization:
                `Bearer ${redisToken}`,

              'Content-Type':
                'application/json'
            },

            body:
              JSON.stringify(command),

            signal:
              controller.signal
          });


        const text =
          await response.text();


        if (!response.ok) {
          throw new Error(
            `Redis error: ${text}`
          );
        }


        let data;

        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(
            'Redis returned an invalid response.'
          );
        }


        return data;

      } finally {

        clearTimeout(timeout);

      }
    }


    // ==========================================
    // READ REQUEST
    // ==========================================

    const body =
      req.body || {};


    const name =
      String(body.name || '')
        .trim();


    const phone =
      String(body.phone || '')
        .replace(/\D/g, '')
        .replace(/^63/, '0');


    const receiptName =
      String(body.receiptName || '')
        .trim()
        .replace(/\s+/g, ' ');


    // ==========================================
    // VALIDATE
    // ==========================================

    if (name.length < 2) {

      return sendJSON(res, 400, {
          ok: false,
          error: 'Invalid player name.'
        });

    }


    if (!/^09\d{9}$/.test(phone)) {

      return sendJSON(res, 400, {
          ok: false,
          error: 'Invalid GCash number.'
        });

    }


    if (receiptName.length < 2) {

      return sendJSON(res, 400, {
          ok: false,
          error:
            'Please enter your GCash name or initials.'
        });

    }


    // ==========================================
    // FIND PLAYER
    // ==========================================

    const playerResult =
      await redis([
        'GET',
        `player:${phone}`
      ]);


    if (!playerResult.result) {

      return sendJSON(res, 404, {
          ok: false,
          error:
            'Player record not found. Please make sure you used the same GCash number when you joined.'
        });

    }


    let player;

    try {

      player =
        JSON.parse(
          playerResult.result
        );

    } catch {

      return sendJSON(res, 500, {
          ok: false,
          error:
            'Player record is corrupted.'
        });

    }


    // ==========================================
    // VERIFY NAME
    // ==========================================

    if (
      String(player.name || '')
        .trim()
        .toLowerCase()
        !==
      name
        .trim()
        .toLowerCase()
    ) {

      return sendJSON(res, 400, {
          ok: false,
          error:
            'Player name does not match the game record.'
        });

    }


    // ==========================================
    // GET PRIZE
    // ==========================================

    const prize =
      Number(player.prize);


    if (
      ![
        10,
        20,
        50,
        100
      ].includes(prize)
    ) {

      return sendJSON(res, 400, {
          ok: false,
          error:
            'No valid prize was found for this player.'
        });

    }


    // ==========================================
    // PREVENT SECOND CASH-OUT
    // ==========================================

    if (player.cashout?.status === 'submitted') {

      return sendJSON(res, 200, {

          ok: true,

          alreadySubmitted: true,

          amount: prize,

          message:
            'Your cash-out request has already been submitted.'

        });

    }


    // ==========================================
    // CREATE CASH-OUT RECORD
    // ==========================================

    const cashout = {

      status:
        'submitted',

      playerName:
        player.name,

      phone:
        phone,

      amount:
        prize,

      receiptName:
        receiptName,

      submittedAt:
        new Date().toISOString()

    };


    // ==========================================
    // SAVE CASH-OUT
    // ==========================================

    const saveResult =
      await redis([
        'SET',

        `cashout:${phone}`,

        JSON.stringify(cashout),

        'NX',

        'EX',

        31536000
      ]);


    // Another request may have won
    // the race.

    if (
      saveResult.result !== 'OK'
    ) {

      return sendJSON(res, 200, {

          ok: true,

          alreadySubmitted: true,

          amount: prize,

          message:
            'Your cash-out request has already been submitted.'

        });

    }


    // ==========================================
    // MARK PLAYER AS CASHED OUT
    // ==========================================

    player.cashout =
      cashout;


    await redis([
      'SET',

      `player:${phone}`,

      JSON.stringify(player),

      'EX',

      31536000
    ]);


    // ==========================================
    // SUCCESS
    // ==========================================

    return sendJSON(res, 200, {

        ok: true,

        alreadySubmitted: false,

        amount:
          prize,

        message:
          'Cash-out request submitted successfully.'

      });


  } catch (error) {

    console.error(
      'CASHOUT ERROR:',
      error
    );


    return sendJSON(res, 500, {

        ok: false,

        error:
          error.message ||
          ('Cash-out v2 server error: ' + String(error))

      });

  }

}
