/**
 * The shared tooltip of the script's controls, on the real chain.
 * @jest-environment jsdom
 */

const bubble = () => document.getElementById('yp-tooltip');
const isOpen = () => Boolean(bubble()?.matches(':popover-open'));
const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

/** jsdom has no PointerEvent. */
const point = (el, type, pointerType) => {
  const event = new MouseEvent(type, { bubbles: true, relatedTarget: document.body });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  el.dispatchEvent(event);
};

const hover = async (el, pointerType = 'mouse') => {
  point(el, 'pointerover', pointerType);
  await frame();
};

const add = (html, parent = document.body) => {
  parent.insertAdjacentHTML('beforeend', html);
  return parent.lastElementChild;
};

describe('tooltip', () => {
  beforeAll(() => {
    require('../src/cleanup-manager.js');
    require('../src/utils.js');
    require('../src/styles.js');
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('shows the words of the hovered control and leaves with the pointer', async () => {
    const btn = add('<button data-yp-tip="Close"><svg></svg></button>');
    await hover(btn.querySelector('svg'));
    expect(isOpen()).toBe(true);
    expect(bubble().textContent).toBe('Close');
    expect(bubble().getAttribute('aria-hidden')).toBe('true');

    await hover(document.body);
    expect(isOpen()).toBe(false);
  });

  test('one element moves into the open dialog, above it', async () => {
    const btn = add('<button data-yp-tip="Stats"></button>');
    await hover(btn);
    const dialog = add('<dialog open><button data-yp-tip="Close"></button></dialog>');
    await hover(dialog.querySelector('button'));
    expect(bubble().parentElement).toBe(dialog);
    expect(document.querySelectorAll('#yp-tooltip')).toHaveLength(1);

    // A closed window takes the element along; the next control brings it back.
    dialog.remove();
    await hover(btn);
    expect(isOpen()).toBe(true);
    expect(bubble().textContent).toBe('Stats');
  });

  test.each(['pointerdown', 'keydown', 'scroll'])('%s hides it', async type => {
    await hover(add('<button data-yp-tip="Close"></button>'));
    document.body.dispatchEvent(new Event(type, { bubbles: true }));
    expect(isOpen()).toBe(false);
  });

  test('stays away from open menus, touch and the hints drawn by CSS', async () => {
    await hover(add('<button data-yp-tip="Speed" aria-expanded="true"></button>'));
    expect(isOpen()).toBe(false);
    await hover(add('<button data-yp-tip="Close"></button>'), 'touch');
    expect(isOpen()).toBe(false);
    const dock = add(
      '<div class="vision-top-center-dock"><button data-yp-tip="Zoom"></button></div>'
    );
    await hover(dock.firstElementChild);
    expect(isOpen()).toBe(false);
  });

  test('keeps inside the window and opens above when there is no room below', async () => {
    const btn = add('<button data-yp-tip="Close"></button>');
    btn.getBoundingClientRect = () => ({
      top: window.innerHeight - 50,
      bottom: window.innerHeight - 18,
      left: window.innerWidth - 40,
      width: 32,
    });
    const width = jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30);
    await hover(btn);
    expect(bubble().style.left).toBe(`${window.innerWidth - 108}px`);
    expect(bubble().style.top).toBe(`${window.innerHeight - 88}px`);
    width.mockRestore();
    height.mockRestore();
  });

  test('no module falls back to the native tooltip', () => {
    const fs = require('fs');
    const path = require('path');
    const src = path.join(__dirname, '..', 'src');
    const native = /(?<!document)\.title = |setAttribute\('title'|\stitle="/;
    const offenders = fs
      .readdirSync(src)
      .filter(file => native.test(fs.readFileSync(path.join(src, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
