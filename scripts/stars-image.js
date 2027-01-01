// Draws the README stargazers picture: an SVG that animates with CSS only, because GitHub
// shows it inside an <img>, where scripts and external files do not load.

// Outlines of the DM Sans letters in use (SIL Open Font License 1.1).
const GLYPHS = /** @type {Record<Weight, Record<string, [number, string]>>} */ (
  /** @type {unknown} */ (require('./stars-glyphs.json'))
);

/** @typedef {'Bold' | 'Regular'} Weight */
/** @typedef {{ login: string, avatar: string }} Person */
/** @typedef {{ person: Person, slot: number, frontAt: number, stagger: number }} Seat */
/** @typedef {{ radiusX: number, radiusY: number, size: number, angleOf: (turn: number) => number, slots: number, seats: Seat[] }} Orbit */
/** @typedef {{ x: number, y: number, size: number, opacity: number, slot: number, layer: string }} Place */
/** @typedef {ReturnType<typeof timeline>} Timeline */

const THEMES = {
  dark: {
    page: '#0d1117',
    text: '#f0f6fc',
    muted: '#9198a1',
    ring: '#3a3f47',
    glass: '#fff',
    rim: '#fff',
    glow: 0.2,
  },
  light: {
    page: '#fff',
    text: '#1f2328',
    muted: '#59636e',
    ring: '#d8dce0',
    glass: '#1c1808',
    rim: '#1f2328',
    glow: 0.3,
  },
};
const GOLD = '#facc15';
const CENTER = { x: 800, y: 400 };
const ONE_ORBIT_MAX = 40;
const NUMBER_SIZE = 640;

/** @param {number} value */
const num = value => String(Number(value.toFixed(2)));
/** @param {number} a @param {number} b @param {number} t */
const mix = (a, b, t) => a + (b - a) * t;
/** @param {number} value */
const clamp = value => Math.min(1, Math.max(0, value));
/** @param {number} length @param {(index: number) => string} draw */
const repeat = (length, draw) => Array.from({ length }, (_, index) => draw(index)).join('');
/** @param {number} value */
const easeInOut = value => (value < 0.5 ? 4 * value ** 3 : 1 - (2 - 2 * value) ** 3 / 2);
/** @param {number} value */
const spring = value => (value >= 1 ? 1 : 1 - Math.exp(-6 * value) * Math.cos(7.5 * value));

/** @param {number} seed */
function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** @param {string} text @param {number} size @param {Weight} weight */
const textWidth = (text, size, weight) =>
  ([...text].reduce((sum, char) => sum + (GLYPHS[weight][char]?.[0] ?? 0), 0) * size) / 1000;

/** @param {string} char @param {Weight} weight */
const glyphId = (char, weight) => `${weight[0]}${char.charCodeAt(0)}`;

/** Every letter once; the texts refer to them. */
const glyphDefs = () =>
  /** @type {Weight[]} */ (['Bold', 'Regular'])
    .flatMap(weight =>
      Object.entries(GLYPHS[weight]).map(([char, [, outline]]) =>
        outline ? `<path id="${glyphId(char, weight)}" d="${outline}"/>` : ''
      )
    )
    .join('');

/** @param {string} text @param {number} size @param {number} x @param {number} y @param {Weight} weight */
function centeredText(text, size, x, y, weight) {
  let pen = 0;
  const letters = [...text].map(char => {
    const [advance, outline] = GLYPHS[weight][char] ?? [0, ''];
    const letter = outline ? `<use href="#${glyphId(char, weight)}" x="${pen}"/>` : '';
    pen += advance;
    return letter;
  });
  const left = x - textWidth(text, size, weight) / 2;
  const scale = size / 1000;
  return `<g transform="translate(${num(left)} ${num(y)}) scale(${scale} ${-scale})">${letters.join('')}</g>`;
}

/** A five-pointed star with rounded corners around 0,0. @param {number} radius */
function starPath(radius) {
  /** @param {number} index */
  const corner = index => {
    const angle = (index * Math.PI) / 5 - Math.PI / 2;
    const distance = index % 2 ? radius / 2 : radius;
    return [Math.cos(angle) * distance, Math.sin(angle) * distance];
  };
  const path = repeat(10, index => {
    const point = corner(index);
    const round = index % 2 ? 0.1 : 0.2;
    /** @param {number} next */
    const toward = next => point.map((value, axis) => num(mix(value, corner(next)[axis], round)));
    return `${index ? 'L' : 'M'}${toward(index - 1)}Q${point.map(num)} ${toward(index + 1)}`;
  });
  return `${path}Z`;
}

/**
 * One loop: everybody passes the front once, all fall into a star, it bursts, the count runs.
 * @param {number} turns how many people pass the front
 */
function timeline(turns) {
  const step = Math.min(1.3, Math.max(0.8, 34 / turns));
  const revolution = turns * step;
  const gather = revolution - step * 0.4;
  const burst = gather + 1.35;
  const length = burst + 4.4;
  // The picture opens just before the star, so a visitor sees the burst at once.
  const start = burst - 0.75;
  return {
    step,
    revolution,
    gather,
    burst,
    length,
    start,
    loop: `${num(length)}s -${num(start)}s`,
    /** @param {number} time */
    at: time => `${num(clamp(time / length) * 100)}%`,
    /** 1 on the orbit, 0 inside the star. @param {number} time @param {number} stagger */
    open: (time, stagger) =>
      time < burst
        ? 1 - easeInOut(clamp((time - gather) / 1.3))
        : spring(clamp((time - burst - stagger) / 1.25)),
    /** Seconds of rotation since the first person was in front. @param {number} time */
    rotation: time =>
      time < burst
        ? time + easeInOut(clamp((time - gather) / 1.3)) * revolution * 0.25
        : time - length,
  };
}

/** Avatar size along the orbit, 1 in front. @param {number} angle */
const perspective = angle => mix(0.5, 1, (Math.cos(angle) + 1) / 2);

/**
 * Spreads the avatars along an ellipse: side by side in front, overlapping at the sides and behind.
 * @param {number} radiusX @param {number} radiusY @param {number} slots
 */
function spread(radiusX, radiusY, slots) {
  const STEPS = 720;
  const filled = [0];
  for (let index = 0; index < STEPS; index++) {
    const angle = ((index + 0.5) / STEPS) * Math.PI;
    const length = Math.hypot(Math.cos(angle) * radiusX, Math.sin(angle) * radiusY);
    const gap = 0.55 + 0.6 * clamp((Math.cos(angle) - 0.25) / 0.45);
    filled.push(filled[index] + (length * Math.PI) / STEPS / perspective(angle) / gap);
  }
  // The same table read the other way: even steps along the queue give the angle.
  const angles = [0];
  for (let index = 1, next = 1; index <= STEPS; index++) {
    const target = (index / STEPS) * filled[STEPS];
    while (next < STEPS && filled[next] < target) next++;
    const part = (target - filled[next - 1]) / (filled[next] - filled[next - 1]);
    angles.push(((next - 1 + part) / STEPS) * Math.PI);
  }
  return {
    size: Math.min(156, (filled[STEPS] * 2) / slots),
    /** @param {number} turn from -0.5 to 0.5, 0 is the front */
    angleOf: turn => {
      const position = Math.min(1, Math.abs(turn) * 2) * STEPS;
      const index = Math.min(STEPS - 1, Math.floor(position));
      return Math.sign(turn) * mix(angles[index], angles[index + 1], position - index);
    },
  };
}

/** @param {Person[]} people @param {Timeline} time @returns {Orbit[]} */
function splitIntoOrbits(people, time) {
  const rings = people.length > ONE_ORBIT_MAX ? 2 : 1;
  const slots = Math.ceil(people.length / rings);
  return Array.from({ length: rings }, (_, ring) => {
    const radiusX = ring ? 500 : 680;
    const radiusY = [[178], [205, 95]][rings - 1][ring];
    return {
      radiusX,
      radiusY,
      ...spread(radiusX, radiusY, slots),
      slots,
      // With two orbits the people in front, and their names, take turns.
      seats: people.flatMap((person, index) =>
        index % rings === ring
          ? [
              {
                person,
                slot: Math.floor(index / rings),
                frontAt: index * time.step,
                stagger: (index % 8) * 0.035,
              },
            ]
          : []
      ),
    };
  });
}

/** 1 while the person is in front and their name is shown. @param {Seat} seat @param {Timeline} time @param {number} now */
function focusAt(seat, time, now) {
  if (now > time.gather && now < time.length - time.step) return 0;
  const away = Math.abs(time.rotation(now) - seat.frontAt) / time.step;
  return Math.exp(-((away / 0.45) ** 2));
}

/** @param {Orbit} orbit @param {Seat} seat @param {Timeline} time @param {number} now @returns {Place} */
function placeAt(orbit, seat, time, now) {
  const turn = (time.rotation(now) - seat.frontAt) / time.revolution;
  const loops = Math.round(turn);
  const angle = orbit.angleOf(turn - loops);
  const open = time.open(now, seat.stagger);
  return {
    x: CENTER.x - Math.sin(angle) * orbit.radiusX * open,
    y: CENTER.y + (Math.cos(angle) * orbit.radiusY + 4) * open,
    size:
      perspective(angle) *
      (1 + 0.2 * focusAt(seat, time, now)) *
      orbit.size *
      mix(0.25, 1, clamp(open)),
    opacity: clamp(open * 3),
    // Counted without wrapping, so sorting by it gives the depth order within a quarter.
    slot: seat.slot + loops * orbit.slots,
    layer: `${Math.cos(angle) >= 0 ? 'front' : 'back'}${angle >= 0 ? 'Passed' : 'Coming'}`,
  };
}

/** @param {Place} place */
const placeStyle = place =>
  `transform:translate(${num(place.x)}px,${num(place.y)}px) scale(${num(place.size / 100)});opacity:${num(place.opacity)}`;

/** @param {Orbit} orbit @param {Seat} seat @param {Timeline} time @param {string} name */
function seatKeyframes(orbit, seat, time, name) {
  const moments = Array.from({ length: 64 }, (_, index) => (index / 64) * time.gather);
  for (let index = 0; index <= 12; index++) moments.push(time.gather + (index / 12) * 1.3);
  for (let index = 0; index <= 16; index++) moments.push(time.burst + (index / 16) ** 1.3 * 1.6);
  for (let index = 1; index <= 4; index++)
    moments.push(mix(time.burst + 1.6, time.length, index / 4));
  for (let index = -5; index <= 5; index++) {
    const now = seat.frontAt + (index / 5) * time.step;
    if (now <= time.gather) moments.push(now < 0 ? now + time.length : now);
  }
  moments.sort((a, b) => a - b);
  const stops = moments.map(
    now => `${time.at(now)}{${placeStyle(placeAt(orbit, seat, time, now))}}`
  );
  return `@keyframes ${name}{${stops.join('')}}`;
}

/** The name and the gold ring appear half a step before the person is in front. @param {number} frontAt @param {Timeline} time */
const nameDelay = (frontAt, time) => num(frontAt - time.step / 2 - time.length - time.start);

/**
 * SVG paints in document order, so each quarter of the orbit has its own layer, sorted by depth,
 * and an avatar has one copy per quarter that shows only while the avatar is there.
 * @param {Orbit} orbit @param {number} ring @param {Timeline} time
 */
function orbitLayers(orbit, ring, time) {
  const FRAME = 1 / 50;
  /** @type {Map<string, { layer: string, slot: number, seat: number, spans: number[][] }>} */
  const copies = new Map();
  let css = '';
  orbit.seats.forEach((seat, index) => {
    css += `${seatKeyframes(orbit, seat, time, `a${ring}-${index}`)}.a${ring}-${index}{${placeStyle(placeAt(orbit, seat, time, 0))};animation:a${ring}-${index} ${time.loop} linear infinite}`;
    for (let now = 0; now < time.length; now += FRAME) {
      const { layer, slot } = placeAt(orbit, seat, time, now);
      const key = `${layer}:${slot}`;
      const copy = copies.get(key) ?? { layer, slot, seat: index, spans: [] };
      const span = copy.spans.at(-1);
      if (span && now - span[1] < FRAME * 1.5) span[1] = now;
      else copy.spans.push([now, now]);
      copies.set(key, copy);
    }
  });
  /** @type {Record<string, string>} */
  const layers = { frontPassed: '', frontComing: '', backPassed: '', backComing: '' };
  /** People who passed the front come nearer with a higher slot, the coming ones with a lower. */
  const rank = (/** @type {{ layer: string, slot: number }} */ { layer, slot }) =>
    layer.endsWith('Passed') ? slot : -slot;
  const sorted = [...copies.values()].sort((a, b) => rank(a) - rank(b));
  sorted.forEach(({ layer, seat, spans }, index) => {
    const name = `v${ring}-${index}`;
    const startsVisible = spans[0][0] === 0;
    const stops = spans.map(([from, to]) => {
      const show = from ? `${time.at(from)}{visibility:visible}` : '';
      const hide =
        to + FRAME * 1.5 < time.length ? `${time.at(to + FRAME)}{visibility:hidden}` : '';
      return show + hide;
    });
    const first = startsVisible ? 'visible' : 'hidden';
    css += `@keyframes ${name}{0%{visibility:${first}}${stops.join('')}}.${name}{visibility:${first};animation:${name} ${time.loop} step-end infinite}`;
    const halo = layer.startsWith('front')
      ? `<circle class="h" style="animation-delay:${nameDelay(orbit.seats[seat].frontAt, time)}s" r="52" fill="none" stroke="${GOLD}" stroke-width="5"/>`
      : '';
    layers[layer] +=
      `<g class="${name}"><g class="a${ring}-${seat}"><use href="#p${ring}-${seat}"/>${halo}</g></g>`;
  });
  return {
    css,
    front: layers.frontComing + layers.frontPassed,
    back: layers.backPassed + layers.backComing,
  };
}

/** The number, drawn once per value it shows while counting. @param {number} total @param {Timeline} time */
function countingNumber(total, time) {
  const size = Math.min(NUMBER_SIZE, (NUMBER_SIZE * 2.6) / String(total).length);
  /** @type {{ value: number, from: number }[]} */
  const shown = [];
  for (let frame = 0; frame <= 50; frame++) {
    const value = Math.round(total * (1 - (1 - frame / 50) ** 3));
    if (value !== shown.at(-1)?.value) shown.push({ value, from: time.burst + 0.3 + frame / 25 });
  }
  let css = '';
  const body = shown
    .map(({ value, from }, index) => {
      const last = index === shown.length - 1;
      const start = time.at(index ? from : time.burst);
      const end = time.at(last ? time.burst : shown[index + 1].from);
      css += last
        ? `@keyframes n${index}{0%{visibility:visible}${end}{visibility:hidden}${start}{visibility:visible}}.n${index}{animation:n${index} ${time.loop} step-end infinite}`
        : `@keyframes n${index}{0%{visibility:hidden}${start}{visibility:visible}${end}{visibility:hidden}}.n${index}{visibility:hidden;animation:n${index} ${time.loop} step-end infinite}`;
      return `<g class="n${index}">${centeredText(String(value), size, CENTER.x, CENTER.y + size * 0.35, 'Bold')}</g>`;
    })
    .join('');
  return { body, css };
}

/** Styles of everything that is not an avatar or a digit. @param {Timeline} time */
function sceneStyles({ at, burst, gather, open, step, loop }) {
  const moments = [0];
  for (let index = 0; index <= 12; index++) moments.push(gather + (index / 12) * 1.3);
  for (let index = 0; index <= 16; index++) moments.push(burst + (index / 16) * 1.45);
  const numberStops = moments.map(
    now => `${at(now)}{transform:scale(${num(Math.max(0, open(now, 0.1)))})}`
  );
  const star = gather + 0.7;
  return [
    `@keyframes o{${numberStops.join('')}100%{transform:none}}.o{transform-origin:${CENTER.x}px ${CENTER.y}px;animation:o ${loop} linear infinite}`,
    `@keyframes k{0%,${at(star)}{transform:scale(0) rotate(-70deg);opacity:1;animation-timing-function:cubic-bezier(.3,0,.3,1.2)}${at(burst)}{transform:scale(1);opacity:1;animation-timing-function:cubic-bezier(.1,.6,.4,1)}${at(burst + 0.5)},100%{transform:scale(3.2) rotate(70deg);opacity:0}}.k{transform:scale(0);animation:k ${loop} infinite}`,
    `@keyframes w{0%,${at(burst)}{transform:scale(.2);opacity:0}${at(burst + 0.04)}{opacity:.8}${at(burst + 1)},100%{transform:scale(1);opacity:0}}.w{opacity:0;animation:w ${loop} cubic-bezier(.1,.7,.3,1) infinite}`,
    `@keyframes u{0%,${at(burst)}{transform:scale(0);opacity:0}${at(burst + 0.1)}{opacity:1}${at(burst + 1.9)},100%{transform:translate(var(--x),var(--y)) rotate(260deg);opacity:0}}.u{opacity:0;animation:u ${loop} cubic-bezier(.1,.75,.25,1) infinite}`,
    `@keyframes f{0%,${at(star - 0.2)}{opacity:0}${at(burst)}{opacity:1}${at(burst + 1.6)},100%{opacity:0}}.f{opacity:0;animation:f ${loop} ease-out infinite}`,
    `@keyframes l{0%{transform:translateY(14px);opacity:0}${at(step * 0.3)},${at(step * 0.75)}{transform:none;opacity:1}${at(step)},100%{transform:translateY(-14px);opacity:0}}.l{opacity:0;animation:l ${loop} linear infinite}`,
    `@keyframes h{0%{opacity:0}${at(step * 0.3)},${at(step * 0.75)}{opacity:1}${at(step)},100%{opacity:0}}.h{opacity:0;animation:h ${loop} linear infinite}`,
    '@keyframes s{0%,45%{transform:translateX(-1500px)}85%,100%{transform:translateX(1700px)}}.s{transform:translateX(-1500px);animation:s 7s cubic-bezier(.5,0,.3,1) infinite}',
    '@keyframes t{0%{transform:scale(.2);opacity:0}20%{opacity:.9}100%{transform:translate(var(--x),var(--y)) rotate(200deg);opacity:0}}.t{opacity:0;animation:t 7s linear infinite}',
    '@keyframes j{0%,100%{transform:none}50%{transform:rotate(72deg) scale(1.15)}}.j{animation:j 3s cubic-bezier(.4,0,.2,1) infinite}',
    '@media (prefers-reduced-motion:reduce){*{animation:none!important}}',
  ].join('');
}

/** Gold stars: some drift upwards all the time, the others fly out of the burst. */
function particles() {
  const random = randomFrom(7);
  const dust = repeat(20, () => {
    const spot = `translate(${num(mix(140, 1460, random()))} ${num(mix(260, 660, random()))})`;
    const drift = `--x:${num(random() * 100 - 50)}px;--y:${num(-70 - random() * 110)}px`;
    return `<g transform="${spot}"><path class="t" style="${drift};animation-delay:-${num(random() * 7)}s" d="${starPath(5 + random() * 8)}"/></g>`;
  });
  const burst = repeat(26, index => {
    const angle = (index / 26) * Math.PI * 2 + random() * 0.2;
    const distance = mix(380, 740, random());
    const flight = `--x:${num(Math.cos(angle) * distance)}px;--y:${num(Math.sin(angle) * distance * 0.5)}px`;
    return `<path class="u" style="${flight}" d="${starPath(13 + random() * 15)}"/>`;
  });
  return { dust, burst };
}

/**
 * @param {{ people: Person[], total: number, repo: string, theme: keyof typeof THEMES }} options
 *   people, newest first; each avatar is a data: URL
 */
function renderStars({ people, total, repo, theme }) {
  const color = THEMES[theme];
  const turns = people.length > ONE_ORBIT_MAX ? Math.ceil(people.length / 2) * 2 : people.length;
  const time = timeline(turns);
  const orbits = splitIntoOrbits(people, time);
  const layers = orbits.map((orbit, ring) => orbitLayers(orbit, ring, time));
  const number = countingNumber(total, time);
  const { dust, burst } = particles();
  const css = [sceneStyles(time), number.css, ...layers.map(layer => layer.css)].join('');

  const avatars = orbits.map((orbit, ring) =>
    orbit.seats
      .map(
        ({ person }, index) =>
          `<g id="p${ring}-${index}"><circle r="49" fill="#fff"/><image href="${person.avatar}" x="-49" y="-49" width="98" height="98" clip-path="url(#round)"/><circle r="49" fill="none" stroke="${color.ring}" stroke-width="2"/></g>`
      )
      .join('')
  );
  const nameY = CENTER.y + orbits[0].radiusY + orbits[0].size / 2 + 60;
  const names = people.map(({ login }, index) => {
    const delay = nameDelay(index * time.step, time);
    return `<g class="l" style="animation-delay:${delay}s">${centeredText(`@${login}`, 32, CENTER.x, nameY, 'Regular')}</g>`;
  });
  const back = layers.map(layer => layer.back).join('');
  const front = layers
    .map(layer => layer.front)
    .reverse()
    .join('');
  const top = CENTER.y - orbits[0].radiusY - 60;
  const caption = 'stars on GitHub';
  const captionLeft = CENTER.x - textWidth(caption, 50, 'Bold') / 2;
  const area = 'x="0" y="0" width="1600" height="880"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 880" role="img" aria-label="${total} stars on GitHub"><style>${css}</style>
<defs><clipPath id="round"><circle r="49"/></clipPath>${glyphDefs()}${avatars.join('')}
<radialGradient id="glow"><stop stop-color="${GOLD}" stop-opacity="${color.glow}"/><stop offset=".45" stop-color="#eab308" stop-opacity="${num(color.glow * 0.38)}"/><stop offset="1" stop-color="#eab308" stop-opacity="0"/></radialGradient>
<linearGradient id="glass" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="175" y2="625"><stop stop-color="${color.glass}" stop-opacity=".46"/><stop offset=".55" stop-color="${color.glass}" stop-opacity=".16"/><stop offset="1" stop-color="${color.glass}" stop-opacity=".28"/></linearGradient>
<linearGradient id="shine"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="gold" x2="1" y2="1"><stop stop-color="#fde68a"/><stop offset=".5" stop-color="${GOLD}"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>
<linearGradient id="depth" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${num(top + 60)}" y2="${CENTER.y - 20}"><stop stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff"/></linearGradient>
<mask id="far" maskUnits="userSpaceOnUse" ${area}><rect ${area} fill="url(#depth)"/></mask>
<mask id="digits" maskUnits="userSpaceOnUse" ${area}><g fill="#fff">${number.body}</g></mask>
<filter id="blur" filterUnits="userSpaceOnUse" x="100" y="${num(top - 40)}" width="1400" height="${num(CENTER.y - top + 120)}"><feGaussianBlur stdDeviation="8"/></filter></defs>
<g transform="translate(${CENTER.x} ${CENTER.y})"><ellipse rx="790" ry="395" fill="url(#glow)"/><ellipse class="f" rx="790" ry="395" fill="url(#glow)"/></g>
<g fill="${GOLD}">${dust}</g>
<g mask="url(#far)">${back}</g>
<g class="o"><g mask="url(#digits)"><rect ${area} fill="${color.page}"/><g mask="url(#far)"><g filter="url(#blur)"><g transform="translate(${CENTER.x} ${CENTER.y}) scale(1.14) translate(${-CENTER.x} ${-CENTER.y})">${back}</g></g></g><ellipse cx="${CENTER.x}" cy="${CENTER.y}" rx="520" ry="360" fill="url(#glow)"/><rect ${area} fill="url(#glass)"/><rect class="s" width="420" height="880" fill="url(#shine)"/></g><g fill="none" stroke="${color.rim}" stroke-opacity=".7" stroke-width="4.5">${number.body}</g></g>
<g>${front}</g>
<g transform="translate(${CENTER.x} ${CENTER.y})"><circle class="w" r="430" fill="none" stroke="${GOLD}" stroke-width="9"/><path class="k" fill="url(#gold)" d="${starPath(110)}"/><g fill="url(#gold)">${burst}</g></g>
<g fill="${color.text}">${names.join('')}</g>
<g fill="${color.text}">${centeredText(caption, 50, CENTER.x + 32, 806, 'Bold')}</g><g transform="translate(${num(captionLeft - 12)} 789)"><path class="j" fill="${GOLD}" d="${starPath(25)}"/></g>
<g fill="${color.muted}">${centeredText(repo, 32, CENTER.x, 856, 'Regular')}</g></svg>
`;
}

module.exports = { renderStars };
