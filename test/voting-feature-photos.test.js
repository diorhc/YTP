/**
 * @jest-environment jsdom
 */

/**
 * Feature-request photo uploads.
 *
 * Creating a feature and uploading its photos are two steps: submit_feature
 * returns the id and owner capability, then each photo is signed, transferred
 * and finalized through the same pipeline the comment composer uses. A failed
 * transfer must keep the created feature and offer a retry rather than discard
 * it, and the owner capability must never reach the DOM or storage.
 */

describe('Voting feature photo uploads', () => {
  const createOkResponse = data => ({
    ok: true,
    headers: new Map(),
    status: 200,
    json: async () => data,
    text: async () => JSON.stringify(data),
  });

  const installGlobals = () => {
    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: {
        byId: id => document.getElementById(id),
        $: (selector, root) => (root || document).querySelector(selector),
        t: key => key,
        setSafeHTML: (el, html) => {
          if (el) el.innerHTML = html;
        },
        cleanupManager: null,
        logSuppressed: jest.fn(),
        onSectionActive: jest.fn(),
        isSettingsModalOpen: jest.fn(() => false),
        safeRequestAnimationFrame: jest.fn(cb => cb(0)),
      },
    });
    Object.defineProperty(window, 'YouTubeSafeDOM', {
      configurable: true,
      writable: true,
      value: {
        escapeHTML: text => text,
        renderTemplateClone: (container, html) => {
          if (!container || container.nodeType !== 1) return;
          const tpl = document.createElement('template');
          tpl.innerHTML = String(html ?? '');
          container.replaceChildren(tpl.content.cloneNode(true));
        },
        createFragment: html => {
          const tpl = document.createElement('template');
          tpl.innerHTML = String(html ?? '');
          return tpl.content;
        },
      },
    });
    Object.defineProperty(globalThis, 'GM_xmlhttpRequest', {
      configurable: true,
      writable: true,
      value: options => {
        options.onload({ status: 200, responseText: '{}' });
        return {
          abort() {
            /* inert handle: the transport already settled */
          },
        };
      },
    });
    if (!window.YouTubePlus) window.YouTubePlus = {};
  };

  const flushTicks = async (n = 8) => {
    for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0));
  };

  const bootFeatureForm = () => {
    jest.resetModules();
    delete window.YouTubePlusVoting;
    delete window.YouTubePlus.Voting;
    require('../src/voting.js');
    const voting = window.YouTubePlusVoting;
    const container = document.createElement('div');
    document.body.appendChild(container);
    voting.createUI(container);
    voting.init(true);
    return { voting, container };
  };

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    window.YouTubePlusConfig = { communityWritesEnabled: true };
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: jest.fn(async () => createOkResponse({})),
    });
    if (!window.YouTubePlus) window.YouTubePlus = {};
    mockLocation({ href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', pathname: '/watch' });
    installGlobals();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete globalThis.GM_xmlhttpRequest;
  });

  test('a feature submit uploads its photos through the shared pipeline', async () => {
    const { voting, container } = bootFeatureForm();
    const api = voting.VotingApi;
    jest.spyOn(api, 'submitFeature').mockResolvedValue({
      success: true,
      data: { id: 'feat-1', ownerCapability: 'cap-secret', title: 'Idea' },
    });
    const sign = jest.spyOn(api, 'signUpload').mockResolvedValue({
      success: true,
      data: { signedUrl: 'https://x.public.blob.vercel-storage.com/y', slotId: 'slot-1' },
    });
    const upload = jest.spyOn(api, 'uploadBinary').mockResolvedValue({ success: true });
    const finalize = jest.spyOn(api, 'finalizeFeatureImage').mockResolvedValue({});

    voting.addPhotoDraft({
      draftId: 'draft-1',
      previewUrl: 'blob:one',
      mimeType: 'image/png',
      blob: new Blob(['x'], { type: 'image/png' }),
      status: 'pending',
    });

    document.getElementById('yp-feature-title').value = 'Idea';
    voting.submitFeatureForm();
    await flushTicks();

    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'feature', parentId: 'feat-1' })
    );
    expect(upload).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledWith('feat-1', 'cap-secret', 'slot-1');
    expect(voting.getAttachedPhotos()).toHaveLength(0);
    // The owner capability never reaches the DOM.
    expect(container.innerHTML).not.toContain('cap-secret');
  });

  test('a failed feature photo upload keeps the feature and offers Retry', async () => {
    const { voting } = bootFeatureForm();
    const api = voting.VotingApi;
    const submit = jest.spyOn(api, 'submitFeature').mockResolvedValue({
      success: true,
      data: { id: 'feat-2', ownerCapability: 'cap-2' },
    });
    jest.spyOn(api, 'signUpload').mockResolvedValue({
      success: true,
      data: { signedUrl: 'https://x.public.blob.vercel-storage.com/y', slotId: 'slot-2' },
    });
    const upload = jest.spyOn(api, 'uploadBinary').mockResolvedValue({ success: false });
    const finalize = jest.spyOn(api, 'finalizeFeatureImage').mockResolvedValue({});

    voting.addPhotoDraft({
      draftId: 'draft-2',
      previewUrl: 'blob:two',
      mimeType: 'image/png',
      blob: new Blob(['x'], { type: 'image/png' }),
      status: 'pending',
    });

    document.getElementById('yp-feature-title').value = 'Idea 2';
    voting.submitFeatureForm();
    await flushTicks();

    const status = document.getElementById('yp-feature-form-status');
    expect(status.textContent).toContain('Feature posted, but some photos failed');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(finalize).not.toHaveBeenCalled();
    // The photo is retained so the retry resumes rather than restarts.
    expect(voting.getAttachedPhotos()).toHaveLength(1);

    upload.mockResolvedValue({ success: true });
    document.getElementById('yp-retry-feature-upload').click();
    await flushTicks();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledWith('feat-2', 'cap-2', 'slot-2');
    expect(voting.getAttachedPhotos()).toHaveLength(0);
  });
});
