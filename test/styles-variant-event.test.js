/**
 * @jest-environment jsdom
 *
 * A variant switch made from the settings window arrives as a settings event.
 * The design system re-reads the stored value first, so the change detector must
 * compare against what was last applied to the DOM, not against the freshly read
 * value; otherwise the surfaces are never told to remount.
 */
describe('design system variant switch from the settings window', () => {
  test('re-reading the stored variant still announces the change', () => {
    jest.resetModules();
    require('../src/cleanup-manager.js');
    require('../src/utils.js');

    const store = {
      variant: 'vision',
      get: key => (key === 'styles.themeVariant' ? store.variant : undefined),
    };
    window.YouTubePlusSettingsStore = store;
    require('../src/styles.js');

    const events = [];
    const onVariant = e => events.push(e.detail);
    document.addEventListener('yp-theme-variant-changed', onVariant);

    jest.useFakeTimers();
    const onResize = jest.fn();
    window.addEventListener('resize', onResize);
    store.variant = 'classic';
    window.dispatchEvent(
      new CustomEvent('youtube-plus-settings-updated', {
        detail: { changedKeys: ['styles.themeVariant'] },
      })
    );

    expect(window.YouTubePlusDesignSystem.getThemeVariant()).toBe('classic');
    expect(events).toEqual([{ variant: 'classic', style: 'glass' }]);

    // YouTube resizes the video only on a window resize.
    expect(onResize).not.toHaveBeenCalled();
    jest.advanceTimersByTime(200);
    expect(onResize).toHaveBeenCalledTimes(1);
    window.removeEventListener('resize', onResize);
    jest.useRealTimers();

    document.removeEventListener('yp-theme-variant-changed', onVariant);
    delete window.YouTubePlusSettingsStore;
  });
});
