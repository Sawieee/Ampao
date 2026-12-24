
const $ = id => document.getElementById(id);

let pick = null;
let busy = false;
let participantName = '';

function go(n) {
  document.querySelectorAll('section').forEach((s, i) => {
    s.classList.toggle('on', i === n - 1);
  });

  document.body.classList.toggle('night', n === 4);
  $('err').textContent = '';
}

function lock(on) {
  document.querySelectorAll('.env').forEach(e => {
    e.disabled = on;
  });
}

// CREATE 20 AMPAO ENVELOPES
const designs = [
  '福',
  '賀',
  '大吉大利',
  '恭喜發財',
  '萬事如意',
  '新年快樂',
  '囍',
  '壓歲包'
];

for (let i = 1; i <= 20; i++) {
  const b = document.createElement('button');

  b.className = 'env';
  b.textContent = designs[(i - 1) % designs.length];
  b.setAttribute('aria-label', 'Ampao ' + i);

  b.onclick = () => {
    if (pick !== null || busy) return;

    pick = i;
    lock(true);

    b.classList.add('pick');

    $('ask').hidden = false;
    $('ask').scrollIntoView({ behavior: 'smooth' });
  };

  $('grid').append(b);
}

// CANCEL AMP AO SELECTION
$('no').onclick = () => {
  if (busy) return;

  pick = null;
  lock(false);

  document.querySelectorAll('.env').forEach(e => {
    e.classList.remove('pick');
  });

  $('ask').hidden = true;
};

// PARTICIPANT REGISTRATION
$('nx').onclick = () => {
  const name = $('nm').value.trim();

  if (name.length < 2) {
    $('err').textContent = 'Ilagay ang iyong pangalan.';
    return;
  }

  participantName = name;

  go(3);
};

// PRESS ENTER TO CONTINUE
$('nm').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    $('nx').click();
  }
});

// CONFIRM AND OPEN AMPAO
$('ok').onclick = async () => {
  
const { data, error } = await db.rpc('draw', {
    p_name: participantName,
    p_env: pick
});

if (error) {
    throw error;
}

const prize = Number(data);

  const pause = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

  try {
    // CONNECT TO SUPABASE
    const [res] = await Promise.all([
      db.rpc('draw', {
        p_name: participantName,
        p_env: pick
      }),
      pause(1800)
    ]);

    if (res.error) {
      throw res.error;
    }

    const prize = Number(res.data);

    // VALIDATE PRIZE
    if (![10, 20, 50, 100].includes(prize)) {
      throw new Error('Invalid prize result.');
    }

    // OPEN AMPAO ANIMATION
    $('pk').className = 'open';

    await pause(800);

    // DISPLAY WINNER
    $('who').textContent =
      'CONGRATULATIONS, ' +
      participantName.toUpperCase() + '!';

    const colors = {
      10: '#7a4a21',
      20: '#d97706',
      50: '#c1121f',
      100: '#6b32a8'
    };

    $('big').className = 'card';
    $('big').style.setProperty('--p', colors[prize]);
    $('big').textContent = '₱' + prize;

    $('won').textContent = 'YOU WON ₱' + prize + '!';

    $('done').hidden = false;

    // COIN CELEBRATION ANIMATION
    const r = $('pk').getBoundingClientRect();

    for (let i = 0; i < 45; i++) {
      const c = document.createElement('i');

      c.className = 'coin';

      c.style.left =
        r.left + r.width / 2 - 15 + 'px';

      c.style.top = r.top + 'px';

      c.style.setProperty(
        '--x',
        (Math.random() - 0.5) * 360 + 'px'
      );

      c.style.setProperty(
        '--y',
        -Math.random() * 320 + 40 + 'px'
      );

      c.style.animationDelay =
        Math.random() * 0.8 + 's';

      document.body.append(c);

      setTimeout(() => c.remove(), 2800);
    }

  } catch (error) {
    $('pk').className = '';

    go(3);

    $('err').textContent =
      error.message || 'Something went wrong. Please try again.';

    // Allow retry. The backend must return the original
    // prize if the previous request was already successful.

    busy = false;

    $('ok').disabled = false;
    $('no').disabled = false;
  }
};
