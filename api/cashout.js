export default async function handler(req) {

  // Only POST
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

    // =====================================
    // REDIS SETTINGS
    // =====================================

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
          error: 'Redis is not configured.'
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json'
          }
        }
      );
    }


    // =====================================
    // REDIS REQUEST WITH TIMEOUT
    // =====================================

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


        return JSON.parse(text);


      } catch (error) {

        if (
          error.name ===
          'AbortError'
        ) {

          throw new Error(
            'Redis server took too long to respond.'
          );

        }

        throw error;

      } finally {

        clearTimeout(timeout);

      }
    }


    // =====================================
    // READ COOKIE
    // =====================================

    const cookie =
      req.headers.get('cookie') || '';


    const match =
      cookie.match(
        /(?:^|;\s*)player_id=([^;]+)/
      );


    if (!match) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Your game session has expired. Please play again.'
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


    const playerId =
      decodeURIComponent(match[1]);


    // =====================================
    // FIND PLAYER PHONE
    // =====================================

    const phoneResult =
      await redis([
        'GET',
        `player-id:${playerId}`
      ]);


    const phone =
      phoneResult.result;


    if (!phone) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Player session was not found.'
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


    // =====================================
    // GET PLAYER
    // =====================================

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
            'Player record was not found.'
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


    const player =
      JSON.parse(
        playerResult.result
      );


    const prize =
      Number(player.prize);


    if (
      ![10, 20, 50, 100]
        .includes(prize)
    ) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'No valid prize was found.'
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


    // =====================================
    // READ FORM
    // =====================================

    const body =
      await req.json();


    const receiptName =
      String(
        body.receiptName || ''
      )
      .trim()
      .replace(/\s+/g, ' ');


    if (
      receiptName.length < 2 ||
      receiptName.length > 80
    ) {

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


    // =====================================
    // CHECK IF ALREADY CASHED OUT
    // =====================================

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


    // =====================================
    // CREATE CASH-OUT
    // =====================================

    const cashout = {

      status: 'submitted',

      name:
        player.name || '',

      phone:
        phone,

      amount:
        prize,

      receiptName:
        receiptName,

      submittedAt:
        new Date().toISOString()

    };


    // =====================================
    // SAVE CASH-OUT
    // =====================================

    await redis([
      'SET',

      `cashout:${phone}`,

      JSON.stringify(cashout),

      'NX',

      'EX',

      31536000

    ]);


    // =====================================
    // MARK PLAYER AS CASHED OUT
    // =====================================

    player.cashout =
      cashout;


    await redis([
      'SET',

      `player:${phone}`,

      JSON.stringify(player),

      'EX',

      31536000

    ]);


    // =====================================
    // IMMEDIATE SUCCESS RESPONSE
    // =====================================

    return new Response(
      JSON.stringify({

        ok: true,

        alreadySubmitted: false,

        amount:
          prize,

        phone:
          phone,

        receiptName:
          receiptName,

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
