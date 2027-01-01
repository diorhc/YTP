const { renderStars } = require('../scripts/stars-image.js');

const AVATAR = 'data:image/png;base64,AAAA';
const draw = (count, total = count) =>
  renderStars({
    people: Array.from({ length: count }, (_, index) => ({
      login: `user-${index}`,
      avatar: AVATAR,
    })),
    total,
    repo: 'diorhc/YTP',
    theme: 'dark',
  });
test.each([1, 5, 34, 36, 41, 100])('draws every one of %i people once', count => {
  const svg = draw(count);
  expect(svg.match(/<image /g)).toHaveLength(count);
  expect(svg.match(/class="l"/g)).toHaveLength(count);
  expect(svg).not.toMatch(/NaN|undefined|Infinity/);
});

test('loads nothing from outside and runs no script, as GitHub requires', () => {
  const svg = draw(36);
  for (const [, target] of svg.matchAll(/(?:href="|url\()([^")]+)/g)) {
    expect(target).toMatch(/^(#|data:image\/)/);
  }
  expect(svg).not.toMatch(/<script|<foreignObject| on[a-z]+=/i);
});

test('every reference inside the picture has a target', () => {
  const svg = draw(41, 1234);
  const ids = new Set([...svg.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
  for (const [, id] of svg.matchAll(/(?:href="|url\()#([^")]+)/g)) expect(ids).toContain(id);
});

test.each([1, 5, 34, 41, 100])('every name is shown once before the burst (%i)', count => {
  const svg = draw(count);
  const [length, start] = svg
    .match(/animation:o ([\d.]+)s -([\d.]+)s/)
    .slice(1)
    .map(Number);
  const shownAt = [...svg.matchAll(/class="l" style="animation-delay:(-[\d.]+)s"/g)].map(
    ([, delay]) => length + start + Number(delay)
  );
  const burst = (Number(svg.match(/@keyframes u\{0%,([\d.]+)%/)[1]) / 100) * length;
  expect(shownAt).toEqual([...shownAt].sort((a, b) => a - b));
  expect(new Set(shownAt).size).toBe(count);
  expect(shownAt.at(-1)).toBeLessThan(burst);
  expect(burst - start).toBeCloseTo(0.75, 1);
});

test('the same people give the same file, so nothing is published without a change', () => {
  expect(draw(36)).toBe(draw(36));
});

test('nearer avatars are painted over farther ones in every quarter of the orbit', () => {
  const svg = draw(34);
  const front = svg.slice(svg.lastIndexOf('</g></g>\n<g><g class="v0-'));
  const visible = [...front.matchAll(/<g class="(v0-\d+)"><g class="a0-(\d+)"/g)]
    .filter(([, name]) => svg.includes(`.${name}{visibility:visible`))
    .map(([, , person]) => Number(person));
  // At second 0 person 0 is in front; 4..1 are coming, 30..33 have passed.
  expect(visible.filter(person => person > 0 && person < 5)).toEqual([4, 3, 2, 1]);
  expect(visible.filter(person => person > 29)).toEqual([30, 31, 32, 33]);
  expect(visible.at(-1)).toBe(0);
});

test.each([34, 40, 100])('the avatars in front do not cover each other (%i)', count => {
  const svg = draw(count);
  const place = index => {
    const style = svg.match(
      new RegExp(
        `\\.a0-${index}\\{transform:translate\\(([\\d.]+)px,([\\d.]+)px\\) scale\\(([\\d.]+)`
      )
    );
    return style.slice(1).map(Number);
  };
  for (const [near, far] of [
    [0, 1],
    [1, 2],
  ]) {
    const [x1, y1, size1] = place(near);
    const [x2, y2, size2] = place(far);
    expect(Math.hypot(x1 - x2, y1 - y2)).toBeGreaterThanOrEqual((size1 + size2) * 50);
  }
});
