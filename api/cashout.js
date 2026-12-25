export default async function handler(req) {

  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Only POST requests are allowed.'
      }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json'
        }
      }
    );
  }

  try {

    const redisUrl =
      process.env.UPSTASH_REDIS_REST_URL ||
      process.env.KV_REST_API_URL;

    const redisToken =
      process.env.UPSTASH_REDIS_REST_TOKEN ||
      process.env.KV_REST_API_TOKEN;

    if (!redisUrl || !redisToken) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: 'Redis is not configured in Vercel.'
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json'
          }
        }
      );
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
      await req.json();


    const name =
      String(body.name || '')
        .trim();


    const phone =
      String(body.phone || '')
        .replace(/\D/g, '');


    const receiptName =
      String(body.receiptName || '')
        .trim()
        .replace(/\s+/g, ' ');


    // ==========================================
    // VALIDATE
    // ==========================================

    if (name.length < 2) {

      return new Response(
        JSON.stringify({
          ok: false,
          error: 'Invalid player name.'
        }),
        {
          status: 400,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

    }


    if (!/^09\d{9}$/.test(phone)) {

      return new Response(
        JSON.stringify({
          ok: false,
          error: 'Invalid GCash number.'
        }),
        {
          status: 400,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

    }


    if (receiptName.length < 2) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Please enter your GCash name or initials.'
        }),
        {
          status: 400,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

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

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Player record not found. Please make sure you used the same GCash number when you joined.'
        }),
        {
          status: 404,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

    }


    let player;

    try {

      player =
        JSON.parse(
          playerResult.result
        );

    } catch {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Player record is corrupted.'
        }),
        {
          status: 500,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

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

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Player name does not match the game record.'
        }),
        {
          status: 400,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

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

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'No valid prize was found for this player.'
        }),
        {
          status: 400,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

    }


    // ==========================================
    // PREVENT SECOND CASH-OUT
    // ==========================================

    if (player.cashout) {

      return new Response(
        JSON.stringify({

          ok: true,

          alreadySubmitted: true,

          amount: prize,

          message:
            'Your cash-out request has already been submitted.'

        }),
        {
          status: 200,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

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

      return new Response(
        JSON.stringify({

          ok: true,

          alreadySubmitted: true,

          amount: prize,

          message:
            'Your cash-out request has already been submitted.'

        }),
        {
          status: 200,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );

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

    return new Response(
      JSON.stringify({

        ok: true,

        alreadySubmitted: false,

        amount:
          prize,

        message:
          'Cash-out request submitted successfully.'

      }),
      {
        status: 200,

        headers: {
          'Content-Type':
            'application/json'
        }
      }
    );


  } catch (error) {

    console.error(
      'CASHOUT ERROR:',
      error
    );


    return new Response(
      JSON.stringify({

        ok: false,

        error:
          error.message ||
          'Unable to submit cash-out request.'

      }),
      {
        status: 500,

        headers: {
          'Content-Type':
            'application/json'
        }
      }
    );

  }

}
