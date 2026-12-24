export default async function handler(req) {

  // Only POST is allowed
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

    // =========================
    // GET REDIS SETTINGS
    // =========================

    const redisUrl =
      process.env.UPSTASH_REDIS_REST_URL ||
      process.env.KV_REST_API_URL;

    const redisToken =
      process.env.UPSTASH_REDIS_REST_TOKEN ||
      process.env.KV_REST_API_TOKEN;

    if (!redisUrl || !redisToken) {
      throw new Error(
        'Redis is not configured.'
      );
    }


    // =========================
    // READ PLAYER COOKIE
    // =========================

    const cookieHeader =
      req.headers.get('cookie') || '';

    const playerMatch =
      cookieHeader.match(
        /(?:^|;\s*)player_id=([^;]+)/
      );

    if (!playerMatch) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Your game session was not found. Please play again.'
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
      decodeURIComponent(
        playerMatch[1]
      );


    // =========================
    // REDIS HELPER
    // =========================

    async function redis(command) {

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
            JSON.stringify(command)

        });


      const text =
        await response.text();


      if (!response.ok) {

        throw new Error(
          `Redis error: ${text}`
        );

      }


      return JSON.parse(text);
    }


    // =========================
    // FIND PLAYER PHONE
    // =========================

    const playerLookup =
      await redis([
        'GET',
        `player-id:${playerId}`
      ]);


    const phone =
      playerLookup.result;


    if (!phone) {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Game session expired. Please play again.'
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


    // =========================
    // GET PLAYER RECORD
    // =========================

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


    // =========================
    // CHECK PRIZE
    // =========================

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


    // =========================
    // READ RECEIPT NAME
    // =========================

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
            'Please enter your GCash receipt name or initials.'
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


    // =========================
    // ONE CASH-OUT ONLY
    // =========================

    const cashoutKey =
      `cashout:${phone}`;


    const lock =
      await redis([
        'SET',
        cashoutKey,

        JSON.stringify({
          status: 'submitted',

          name:
            player.name,

          phone:
            phone,

          prize:
            prize,

          receiptName:
            receiptName,

          submittedAt:
            new Date().toISOString()
        }),

        'NX',

        'EX',

        31536000
      ]);


    if (lock.result !== 'OK') {

      return new Response(
        JSON.stringify({
          ok: false,
          error:
            'Your cash-out request has already been submitted.'
        }),
        {
          status: 409,
          headers: {
            'Content-Type':
              'application/json'
          }
        }
      );
    }


    // =========================
    // UPDATE PLAYER RECORD
    // =========================

    player.cashout = {

      status:
        'submitted',

      receiptName:
        receiptName,

      submittedAt:
        new Date().toISOString()

    };


    await redis([
      'SET',

      `player:${phone}`,

      JSON.stringify(player),

      'EX',

      31536000
    ]);


    // =========================
    // SUCCESS
    // =========================

    return new Response(
      JSON.stringify({

        ok: true,

        message:
          'Cash-out request submitted successfully.',

        amount:
          prize,

        phone:
          phone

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
