// Renders one stable, plugin-owned search row and adds Lidarr actions to its cards.

(function () {
  const STUB_TAG = 'mdiscover-stub';
  const SEARCH_DEBOUNCE_MS = 200;
  const SEARCH_RESULT_LIMIT = 100;
  const SEARCH_CACHE_MS = 5 * 60 * 1000;
  const SEARCH_CACHE_LIMIT = 20;
  const BUTTON_CLASS = 'mdiscover-request-button';
  const STYLE_ID = 'mdiscover-request-styles';
  const SEARCH_SECTION_CLASS = 'mdiscover-search-section';
  const SEARCH_SECTION_TITLE = 'Discover on JellyMusicDiscovery';
  const SEARCH_LOADING_CLASS = 'mdiscover-search-loading';
  const REQUEST_ICON = '<svg class="' + BUTTON_CLASS + '-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v9.59l2.3-2.3a1 1 0 1 1 1.4 1.42l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.42l2.3 2.3V4a1 1 0 0 1 1-1zM5 19a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1z"/></svg>';

  let searchGeneration = 0;
  let searchTimer = null;
  let scheduledQuery = '';
  let inFlightQuery = '';
  let inFlightGeneration = 0;
  let searchLoadingGeneration = 0;
  let failedQuery = '';
  let renderedQuery = '';
  let renderedCount = 0;
  let sourceSyncQueued = false;
  let observedSearchPage = null;
  let searchPageObserver = null;
  const searchCache = new Map();
  let searchCacheEpoch = 0;

  function getApi() {
    return window.ApiClient ?? null;
  }

  function pluginRequestUrl(kind, itemId) {
    const path = kind === 'artist'
      ? `mdiscover/request/artist/${itemId}`
      : `mdiscover/request/album/${itemId}`;
    return getApi()?.getUrl(path) ?? `/${path}`;
  }

  function installStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .mdiscover-request-host { position: relative !important; }
      .mdiscover-lidarr-status {
        position: absolute; z-index: 25; top: 6px; right: 6px;
        display: inline-flex; align-items: center; justify-content: center;
        width: clamp(24px, 12cqw, 32px); height: clamp(24px, 12cqw, 32px);
        border: 1px solid rgba(255,255,255,0.3); border-radius: 50%; color: #fff;
        background: rgba(76, 76, 86, 0.94); font-size: 15px; font-weight: 700;
        line-height: 1; pointer-events: none; text-shadow: 0 1px 2px rgba(0,0,0,0.8);
        box-shadow: 0 0 1px rgba(255,255,255,0.4) inset, 0 4px 12px rgba(0,0,0,0.6);
      }
      .mdiscover-lidarr-status[data-state="requested"],
      .mdiscover-lidarr-status[data-state="library"] { background: rgba(20, 125, 68, 0.94); }
      .mdiscover-lidarr-status[data-state="matched"],
      .mdiscover-lidarr-status[data-state="unmonitored"] { background: rgba(120, 78, 16, 0.94); }
      .mdiscover-lidarr-status[data-state="no-match"],
      .mdiscover-lidarr-status[data-state="unconfigured"] { background: rgba(150, 35, 40, 0.94); }
      .mdiscover-lidarr-card .mdiscover-lidarr-status[data-state="matched"],
      .mdiscover-lidarr-card .mdiscover-lidarr-status[data-state="unmonitored"] { display: none; }
      .mdiscover-lidarr-status-icon { width: 1em; height: 1em; }
      .mdiscover-search-card .cardScalable { container-type: inline-size; }
      .mdiscover-media-badge {
        position: absolute; z-index: 24; top: 6px; left: 6px;
        max-width: calc(100% - 48px); padding: 0.26em 0.7em;
        border: 1px solid rgba(255,255,255,0.28); border-radius: 999px;
        color: #fff; font-size: clamp(0.7rem, 6.4cqw, 1rem); font-weight: 700;
        line-height: 1.2; letter-spacing: 0.08em; text-transform: uppercase;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        text-shadow: 0 1px 2px rgba(0,0,0,0.45); box-shadow: 0 2px 6px rgba(0,0,0,0.45);
      }
      .mdiscover-media-badge[data-type="MusicArtist"] { background: #0f9f6e; }
      .mdiscover-media-badge[data-type="MusicAlbum"] { background: #3b6fe0; }
      .mdiscover-media-badge[data-type="Audio"] { background: #d92cb8; }
      .mdiscover-source-card, .mdiscover-source-row-hidden,
      .mdiscover-local-duplicate, .mdiscover-empty-discovery,
      .mdiscover-search-pending, .mdiscover-native-empty-hidden { display: none !important; }
      .searchResults.mdiscover-ordered-results { display: flex; flex-direction: column; }
      .searchResults.mdiscover-ordered-results > .mdiscover-search-section { order: 1; }
      .searchResults.mdiscover-ordered-results > .jellyseerr-section { order: 2; }
      .mdiscover-search-card .cardBox { overflow: visible !important; }
      .mdiscover-requestable-card .cardOverlayContainer [data-action="resume"] {
        display: none !important;
      }
      .mdiscover-request-action {
        position: absolute; z-index: 30; inset: 0;
        display: flex; align-items: center; justify-content: center;
        opacity: 0; transition: opacity 0.15s ease-in-out; pointer-events: none;
      }
      .mdiscover-request-host:hover .mdiscover-request-action,
      .mdiscover-request-host:focus-within .mdiscover-request-action { opacity: 1; }
      .${BUTTON_CLASS} {
        position: static; z-index: auto; left: auto; right: auto; bottom: auto;
        display: flex; align-items: center; justify-content: center; gap: 6px;
        min-width: 112px; min-height: 36px; border: 0; border-radius: 5px; padding: 7px 12px;
        color: #fff; background: #6941c6; font: inherit; font-weight: 600;
        cursor: pointer; box-shadow: 0 1px 4px rgba(0,0,0,0.5);
        opacity: 1; pointer-events: auto;
      }
      .${BUTTON_CLASS}:disabled { cursor: default; background: #25834c; }
      .${BUTTON_CLASS}[data-lidarr-state="checking"] { background: #555560; }
      .${BUTTON_CLASS}[data-lidarr-state="no-match"],
      .${BUTTON_CLASS}[data-lidarr-state="unconfigured"] { background: #8d292e; }
      .${BUTTON_CLASS}[data-lidarr-state="unavailable"],
      .${BUTTON_CLASS}[data-lidarr-state="unknown"] { background: #555560; }
      .${BUTTON_CLASS}-icon { width: 16px; height: 16px; flex-shrink: 0; fill: currentColor; }
      .mdiscover-search-error { padding: 1em; opacity: 0.8; }
      .mdiscover-search-loading {
        display: flex; align-items: center; gap: 0.5em; padding: 0.35em 0;
        font-size: 0.9em; opacity: 0.8;
      }
      .mdiscover-search-spinner {
        width: 1em; height: 1em; box-sizing: border-box;
        border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%;
        animation: mdiscover-search-spin 0.8s linear infinite;
      }
      @keyframes mdiscover-search-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .mdiscover-search-spinner { animation: none; }
      }
    `;
    document.head.appendChild(style);
  }

  function requestKind(type) {
    if (type === 'MusicArtist') return 'artist';
    if (type === 'MusicAlbum' || type === 'Audio') return 'album';
    return null;
  }

  function requestTypeLabel(type) {
    if (type === 'MusicArtist') return 'Artist';
    if (type === 'MusicAlbum') return 'Album';
    if (type === 'Audio') return 'Song';
    return 'Item';
  }

  function normalizeLidarrStatus(status) {
    if (!status) return null;
    return {
      configured: Boolean(status.configured ?? status.Configured),
      available: Boolean(status.available ?? status.Available),
      matched: Boolean(status.matched ?? status.Matched),
      inLidarr: Boolean(status.inLidarr ?? status.InLidarr),
      monitored: Boolean(status.monitored ?? status.Monitored),
    };
  }

  function getLidarrStatusPresentation(status) {
    status = normalizeLidarrStatus(status);
    if (!status) return { state: 'unknown', label: 'Lidarr status unavailable', symbol: '?' };
    if (!status.configured) return { state: 'unconfigured', label: 'Lidarr not configured', symbol: '×' };
    if (!status.available) return { state: 'unavailable', label: 'Lidarr unavailable', symbol: '?' };
    if (!status.matched) return { state: 'no-match', label: 'No Lidarr match', symbol: '×' };
    if (status.monitored) return { state: 'requested', label: 'Requested · monitored', symbol: '✓' };
    if (status.inLidarr) return { state: 'unmonitored', label: 'In Lidarr · not monitored', symbol: '!' };
    return { state: 'matched', label: 'Lidarr match · not requested', symbol: '✓' };
  }

  function renderLidarrStatus(element, status) {
    const presentation = getLidarrStatusPresentation(status);
    element.dataset.state = presentation.state;
    element.title = presentation.label;
    element.setAttribute('aria-label', presentation.label);
    const icon = document.createElement('span');
    icon.className = 'mdiscover-lidarr-status-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = presentation.symbol;
    element.replaceChildren(icon);
  }

  function setCardLidarrStatus(card, status, pending = false) {
    const badge = card.querySelector('.mdiscover-lidarr-status');
    const button = card.querySelector('.' + BUTTON_CLASS);
    if (!badge || !button) return;
    renderLidarrStatus(badge, status);
    if (pending) {
      badge.dataset.state = 'checking';
      badge.title = 'Checking Lidarr status';
      badge.setAttribute('aria-label', badge.title);
      badge.querySelector('.mdiscover-lidarr-status-icon').textContent = '…';
    }
    const noMatch = status?.configured && status?.available && !status?.matched;
    const unconfigured = status && !status.configured;
    button.disabled = Boolean(pending || status?.monitored || noMatch || unconfigured);
    button.dataset.lidarrState = pending ? 'checking' : getLidarrStatusPresentation(status).state;
    const label = pending ? 'Checking…' : status?.monitored ? 'Requested'
      : noMatch || unconfigured ? 'Unavailable' : 'Request';
    button.innerHTML = REQUEST_ICON + '<span>' + label + '</span>';
  }

  function decorate(card, item, lidarrStatus, isLocalArtist = false, statusPending = false) {
    if (card.dataset.mdiscoverDecorated === '1') return;
    const kind = requestKind(item.type);
    if (!kind) return;

    installStyles();
    card.dataset.mdiscoverDecorated = '1';
    const imageContainer = card.querySelector('.cardImageContainer');
    if (imageContainer) {
      const typeBadge = document.createElement('span');
      typeBadge.className = 'mdiscover-media-badge';
      typeBadge.dataset.type = item.type;
      typeBadge.textContent = requestTypeLabel(item.type);
      imageContainer.appendChild(typeBadge);
    }

    if (isLocalArtist) {
      const statusBadge = document.createElement('span');
      statusBadge.className = 'mdiscover-lidarr-status';
      statusBadge.dataset.state = 'library';
      statusBadge.title = 'In your Jellyfin library';
      statusBadge.setAttribute('aria-label', statusBadge.title);
      const icon = document.createElement('span');
      icon.className = 'mdiscover-lidarr-status-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '✓';
      statusBadge.appendChild(icon);
      (imageContainer ?? card.querySelector('.cardBox') ?? card).appendChild(statusBadge);
      return;
    }

    card.classList.add('mdiscover-requestable-card');
    const host = card.querySelector('.cardBox') ?? card;
    host.style.position = 'relative';
    host.classList.add('mdiscover-request-host');

    const statusBadge = document.createElement('span');
    statusBadge.className = 'mdiscover-lidarr-status';
    renderLidarrStatus(statusBadge, lidarrStatus);
    (imageContainer ?? host).appendChild(statusBadge);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    button.setAttribute('aria-label', kind === 'artist' ? 'Request artist' : 'Request album');
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (kind === 'artist' && !window.confirm(`Request the full discography for ${item.name}? Lidarr may monitor and search many albums.`)) return;
      button.disabled = true;
      button.innerHTML = '<span>Requesting…</span>';
      try {
        const api = getApi();
        const body = await api.ajax({ type: 'POST', url: pluginRequestUrl(kind, item.id), dataType: 'json' });
        searchCache.clear();
        searchCacheEpoch += 1;
        const statusResponse = await api.ajax({
          type: 'POST',
          url: api.getUrl('mdiscover/lidarr/status'),
          data: JSON.stringify([item.id]),
          contentType: 'application/json',
          dataType: 'json',
        }).catch(() => null);
        const statusRow = (statusResponse?.items ?? statusResponse?.Items ?? [])[0];
        const updatedStatus = normalizeLidarrStatus(statusRow?.status ?? statusRow?.Status);
        if (updatedStatus) {
          setCardLidarrStatus(card, updatedStatus);
        } else {
          button.innerHTML = '<span>Requested</span>';
          button.disabled = true;
        }
        toast(body?.message ?? body?.Message ?? 'Request sent to Lidarr.');
      } catch (errOrResponse) {
        button.disabled = false;
        button.innerHTML = REQUEST_ICON + '<span>Request</span>';
        let message = 'Request failed.';
        if (errOrResponse && typeof errOrResponse.json === 'function') {
          const errBody = await errOrResponse.json().catch(() => null);
          message = errBody?.message ?? errBody?.Message ?? `Request failed (${errOrResponse.status}).`;
        } else if (errOrResponse?.message) {
          message = errOrResponse.message;
        }
        toast(message);
      }
    });

    const action = document.createElement('div');
    action.className = 'mdiscover-request-action';
    action.appendChild(button);
    host.appendChild(action);
    setCardLidarrStatus(card, lidarrStatus, statusPending);
  }

  function toast(msg) {
    const el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);padding:10px 16px;background:#222;color:#fff;border-radius:6px;z-index:10000;font-size:14px;';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function normalizeItemId(id) {
    return String(id ?? '').replaceAll('-', '').toLowerCase();
  }

  function normalizeSearchValue(value) {
    let normalized = [...String(value ?? '').toLocaleLowerCase()]
      .filter(character => /[\p{L}\p{N}]/u.test(character))
      .join('');
    if (normalized.startsWith('the') && normalized.length > 3) normalized = normalized.slice(3);
    return normalized;
  }

  function searchNameMatchScore(query, candidate) {
    const queryKey = normalizeSearchValue(query);
    const candidateKey = normalizeSearchValue(candidate);
    if (!queryKey || !candidateKey) return 100;
    if (candidateKey === queryKey) return 0;
    if (candidateKey.startsWith(queryKey)) return 1;
    if (candidateKey.includes(queryKey)) return 2;
    return 100;
  }

  function itemArtistNames(item) {
    return [
      item.AlbumArtist,
      ...(item.Artists ?? []),
      ...(item.ArtistItems ?? []).map(artist => artist?.Name),
      ...(item.AlbumArtists ?? []).map(artist => artist?.Name),
    ].filter(Boolean);
  }

  function discoveryRelevanceScore(query, item) {
    const typeOrder = item.Type === 'MusicArtist' ? 0 : item.Type === 'MusicAlbum' ? 1 : 2;
    const titleScore = searchNameMatchScore(query, item.Name);
    const artistScore = Math.min(100, ...itemArtistNames(item).map(name => searchNameMatchScore(query, name)));
    const matchScore = titleScore < 100
      ? titleScore
      : artistScore < 100 ? 10 + artistScore : 100;
    return typeOrder * 100_000 + matchScore;
  }

  async function fetchLidarrStatuses(api, items, onBatch, isCurrent) {
    const statuses = new Map();
    let next = 0;
    async function worker() {
      while (next < items.length && isCurrent()) {
        const batch = items.slice(next, next + 5);
        next += batch.length;
        try {
          const response = await api.ajax({
            type: 'POST',
            url: api.getUrl('mdiscover/lidarr/status'),
            data: JSON.stringify(batch.map(item => item.Id)),
            contentType: 'application/json',
            dataType: 'json',
          });
          (response?.items ?? response?.Items ?? []).forEach(entry => {
            const id = entry?.id ?? entry?.Id;
            const status = entry?.status ?? entry?.Status;
            if (id && status) statuses.set(normalizeItemId(id), normalizeLidarrStatus(status));
          });
        } catch (error) {
          console.warn('[JellyMusicDiscovery] Could not load Lidarr search statuses.', error);
        }
        if (isCurrent()) onBatch(batch, statuses);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, Math.ceil(items.length / 5)) }, () => worker()));
    return statuses;
  }

  function createSearchSection(searchResults) {
    const section = document.createElement('div');
    section.className = `verticalSection emby-scroller-container ${SEARCH_SECTION_CLASS}`;
    section.dataset.mdiscoverSearchSection = '1';

    const title = document.createElement('h2');
    title.className = 'sectionTitle sectionTitle-cards focuscontainer-x padded-left padded-right';
    title.textContent = SEARCH_SECTION_TITLE;
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'paper-icon-button-light';
    refresh.title = 'Refresh music discovery results';
    refresh.setAttribute('aria-label', refresh.title);
    const refreshIcon = document.createElement('span');
    refreshIcon.className = 'material-icons refresh';
    refreshIcon.setAttribute('aria-hidden', 'true');
    refresh.appendChild(refreshIcon);
    refresh.addEventListener('click', () => scheduleSearch(true, true));
    title.appendChild(refresh);
    section.appendChild(title);

    const scroller = document.createElement('div');
    scroller.setAttribute('is', 'emby-scroller');
    scroller.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller';
    scroller.dataset.horizontal = 'true';
    scroller.dataset.centerfocus = 'card';

    const items = document.createElement('div');
    items.setAttribute('is', 'emby-itemscontainer');
    items.className = 'focuscontainer-x itemsContainer scrollSlider';
    if (document.querySelector('.alphaPicker-tv')) {
      items.classList.add('itemsContainer-tv', 'animatedScrollX');
    }
    scroller.appendChild(items);
    section.appendChild(scroller);

    const seerrSection = searchResults.querySelector('.jellyseerr-section');
    if (seerrSection) searchResults.insertBefore(section, seerrSection);
    else searchResults.appendChild(section);
    return section;
  }

  function getSearchSection() {
    const searchResults = currentSearchResults();
    if (!searchResults) return null;
    return searchResults.querySelector('.' + SEARCH_SECTION_CLASS) ?? createSearchSection(searchResults);
  }

  function itemDetailsUrl(item) {
    const id = encodeURIComponent(item.Id);
    const serverId = encodeURIComponent(item.ServerId ?? getApi()?.serverId?.() ?? '');
    return `#/details?id=${id}&serverId=${serverId}`;
  }

  function setItemActionData(element, item) {
    element.dataset.id = item.Id;
    element.dataset.serverid = item.ServerId ?? getApi()?.serverId?.() ?? '';
    element.dataset.type = item.Type;
    element.dataset.mediatype = item.MediaType ?? '';
    element.dataset.isfolder = String(Boolean(item.IsFolder));
    element.dataset.action = 'link';
    element.href = itemDetailsUrl(item);
    element.classList.add('itemAction');
  }

  function createSearchCard(api, item, lidarrStatus, statusPending = false) {
    const type = item.Type;
    const isStub = (item.Tags ?? []).includes(STUB_TAG);
    const isLocalArtist = type === 'MusicArtist' && !isStub;
    const card = document.createElement('div');
    card.className = 'card overflowSquareCard card-hoverable mdiscover-search-card';
    if ((item.Tags ?? []).includes('mdiscover-lidarr')) card.classList.add('mdiscover-lidarr-card');
    card.dataset.id = item.Id;
    card.dataset.serverid = item.ServerId ?? api.serverId?.() ?? '';
    card.dataset.type = type;
    card.dataset.mediatype = item.MediaType ?? '';
    card.dataset.isfolder = String(Boolean(item.IsFolder));
    if (isLocalArtist) card.dataset.mdiscoverLocal = '1';

    const box = document.createElement('div');
    box.className = 'cardBox cardBox-bottompadded';
    const scalable = document.createElement('div');
    scalable.className = 'cardScalable';
    const padder = document.createElement('div');
    padder.className = 'cardPadder cardPadder-overflowSquare';
    const icon = document.createElement('span');
    const iconName = type === 'MusicArtist' ? 'person'
      : type === 'MusicAlbum' ? 'album' : 'audiotrack';
    icon.className = `cardImageIcon material-icons ${iconName}`;
    icon.setAttribute('aria-hidden', 'true');
    padder.appendChild(icon);

    const image = document.createElement(isStub ? 'div' : 'a');
    image.className = 'cardImageContainer coveredImage cardContent';
    image.setAttribute('aria-label', item.Name ?? '');
    image.setAttribute('role', 'img');
    if (!isStub) setItemActionData(image, item);
    const imageTag = item.ImageTags?.Primary;
    if (imageTag) {
      const imageUrl = api.getImageUrl(item.Id, {
        type: 'Primary',
        tag: imageTag,
        fillWidth: 300,
        fillHeight: 300,
        quality: 96,
      });
      image.style.backgroundImage = `url("${imageUrl.replace(/["\\]/g, '\\$&')}")`;
    }
    scalable.append(padder, image);

    const overlay = document.createElement('div');
    overlay.className = 'cardOverlayContainer';
    if (!isStub) {
      overlay.classList.add('itemAction');
      overlay.dataset.action = 'link';
    }
    if (!isStub && type === 'Audio') {
      const play = document.createElement('button');
      play.type = 'button';
      play.setAttribute('is', 'paper-icon-button-light');
      play.className = 'cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light cardOverlayFab-primary';
      play.dataset.action = 'resume';
      play.title = 'Play';
      const playIcon = document.createElement('span');
      playIcon.className = 'material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover play_arrow';
      playIcon.setAttribute('aria-hidden', 'true');
      play.appendChild(playIcon);
      overlay.appendChild(play);
    }
    if (!isStub) {
      const more = document.createElement('div');
      more.className = 'cardOverlayButton-br flex';
      const menu = document.createElement('button');
      menu.type = 'button';
      menu.setAttribute('is', 'paper-icon-button-light');
      menu.className = 'cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light';
      menu.dataset.action = 'menu';
      menu.title = 'More';
      const menuIcon = document.createElement('span');
      menuIcon.className = 'material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover more_vert';
      menuIcon.setAttribute('aria-hidden', 'true');
      menu.appendChild(menuIcon);
      more.appendChild(menu);
      overlay.appendChild(more);
    }
    scalable.appendChild(overlay);
    box.appendChild(scalable);

    const titleRow = document.createElement('div');
    titleRow.className = 'cardText cardTextCentered cardText-first';
    const titleBdi = document.createElement('bdi');
    const titleLink = document.createElement(isStub ? 'span' : 'a');
    titleLink.textContent = item.Name ?? '';
    titleLink.title = item.Name ?? '';
    if (!isStub) {
      titleLink.className = 'textActionButton';
      setItemActionData(titleLink, item);
    }
    titleBdi.appendChild(titleLink);
    titleRow.appendChild(titleBdi);
    box.appendChild(titleRow);

    const artist = itemArtistNames(item)[0];
    if (type !== 'MusicArtist' && artist) {
      const artistRow = document.createElement('div');
      artistRow.className = 'cardText cardTextCentered cardText-secondary';
      const artistBdi = document.createElement('bdi');
      artistBdi.textContent = artist;
      artistRow.appendChild(artistBdi);
      box.appendChild(artistRow);
    }

    card.appendChild(box);
    decorate(card, {
      id: item.Id,
      type,
      name: item.Name,
    }, lidarrStatus, isLocalArtist, statusPending);
    return card;
  }

  function getCurrentSearchQuery() {
    const input = document.querySelector('#searchPage #searchTextInput');
    if (input) return input.value.trim();
    return new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('query')?.trim() ?? '';
  }

  function isSearchRoute() {
    return window.location.hash.split('?')[0] === '#/search';
  }

  function currentSearchResults() {
    const page = document.querySelector('#searchPage');
    if (!page) return null;
    const nativeResults = page.querySelector('.searchResults:not(.mdiscover-fallback-results)');
    const fallback = page.querySelector('.mdiscover-fallback-results');
    if (nativeResults) {
      fallback?.remove();
      page.querySelector('.noItemsMessage')?.classList.remove('mdiscover-native-empty-hidden');
      return nativeResults;
    }
    if (fallback) return fallback;
    if (!isSearchRoute() || getCurrentSearchQuery().length < 2 || !page.querySelector('.noItemsMessage')) return null;
    const results = document.createElement('div');
    results.className = 'searchResults padded-top padded-bottom-page mdiscover-fallback-results';
    page.appendChild(results);
    return results;
  }

  function containsDiscoveryImage(card) {
    return [...card.querySelectorAll('.cardImageContainer')].some(image => {
      const source = `${image.dataset.src ?? ''} ${image.style.backgroundImage ?? ''}`;
      return /[?&]tag=deezer-/i.test(source);
    });
  }

  function getNativeSearchItemIds(searchResults) {
    return new Set([...searchResults.querySelectorAll(
      '.verticalSection:not(.jellyseerr-section):not(.' + SEARCH_SECTION_CLASS + ') .card[data-id]'
    )].map(card => normalizeItemId(card.dataset.id)));
  }

  function syncNativeSearchRows() {
    const searchResults = currentSearchResults();
    if (!searchResults) return;
    const nativeItemIds = getNativeSearchItemIds(searchResults);
    searchResults.querySelectorAll('.verticalSection:not(.jellyseerr-section):not(.' + SEARCH_SECTION_CLASS + ')')
      .forEach(row => {
        const cards = [...row.querySelectorAll('.card[data-id]')];
        cards.forEach(card => {
          card.classList.toggle('mdiscover-source-card', containsDiscoveryImage(card));
        });
        const allDiscovery = cards.length > 0 && cards.every(card => card.classList.contains('mdiscover-source-card'));
        row.classList.toggle('mdiscover-source-row-hidden', allDiscovery);
        if (row.dataset.mdiscoverHiddenRow === '1') {
          delete row.dataset.mdiscoverHiddenRow;
          row.hidden = false;
        }
      });

    const discoverySection = searchResults.querySelector('.' + SEARCH_SECTION_CLASS);
    if (searchResults.classList.contains('mdiscover-fallback-results')) {
      document.querySelector('#searchPage .noItemsMessage')?.classList.toggle(
        'mdiscover-native-empty-hidden', Boolean(discoverySection?.querySelector('.mdiscover-search-card')));
    }
    searchResults.classList.toggle('mdiscover-ordered-results', Boolean(discoverySection));
    if (discoverySection) {
      const localArtistCards = [...discoverySection.querySelectorAll('.mdiscover-search-card[data-mdiscover-local="1"]')];
      localArtistCards.forEach(card => {
        card.classList.toggle('mdiscover-local-duplicate', nativeItemIds.has(normalizeItemId(card.dataset.id)));
      });
      const cards = [...discoverySection.querySelectorAll('.mdiscover-search-card')];
      discoverySection.classList.toggle(
        'mdiscover-empty-discovery',
        cards.length > 0 && cards.every(card => card.classList.contains('mdiscover-local-duplicate'))
      );
    }
  }

  function queueNativeSearchSync() {
    if (sourceSyncQueued) return;
    sourceSyncQueued = true;
    const schedule = window.requestAnimationFrame ?? (callback => setTimeout(callback, 0));
    schedule(() => {
      sourceSyncQueued = false;
      syncNativeSearchRows();
    });
  }

  function clearSearchResults() {
    document.querySelector('#searchPage .' + SEARCH_SECTION_CLASS)?.remove();
    renderedCount = 0;
    renderedQuery = '';
    queueNativeSearchSync();
  }

  function showSearchLoading() {
    const section = getSearchSection();
    const items = section?.querySelector('.itemsContainer');
    if (!section || !items || items.querySelector('.' + SEARCH_LOADING_CLASS)) return;
    section.dataset.query = scheduledQuery;
    section.classList.remove('mdiscover-search-pending', 'mdiscover-empty-discovery');
    const loading = document.createElement('div');
    loading.className = SEARCH_LOADING_CLASS;
    loading.setAttribute('role', 'status');
    const spinner = document.createElement('span');
    spinner.className = 'mdiscover-search-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = 'Searching music discovery...';
    loading.append(spinner, text);
    items.replaceChildren(loading);
    queueNativeSearchSync();
  }

  function hideSearchLoading() {
    document.querySelector('#searchPage .' + SEARCH_LOADING_CLASS)?.remove();
  }

  function cancelSearch() {
    searchGeneration += 1;
    clearTimeout(searchTimer);
    searchTimer = null;
    scheduledQuery = '';
    inFlightQuery = '';
    searchLoadingGeneration = 0;
    failedQuery = '';
    hideSearchLoading();
    clearSearchResults();
  }

  function scheduleSearch(force = false, skipCache = false) {
    if (!isSearchRoute()) {
      if (scheduledQuery || renderedQuery || inFlightQuery) cancelSearch();
      return;
    }
    const query = getCurrentSearchQuery();
    if (query.length < 2) {
      if (scheduledQuery || renderedQuery || inFlightQuery) cancelSearch();
      return;
    }
    if (!currentSearchResults()) {
      if (scheduledQuery || renderedQuery || inFlightQuery) cancelSearch();
      return;
    }
    if (!force && query === scheduledQuery
      && (searchTimer !== null || inFlightQuery === query || renderedQuery === query || failedQuery === query)) return;

    const section = document.querySelector('#searchPage .' + SEARCH_SECTION_CLASS);
    if (section && section.dataset.query !== query) section.classList.add('mdiscover-search-pending');
    clearTimeout(searchTimer);
    scheduledQuery = query;
    failedQuery = '';
    const generation = ++searchGeneration;
    searchLoadingGeneration = 0;
    hideSearchLoading();
    searchTimer = setTimeout(() => {
      searchTimer = null;
      runSearch(query, generation, skipCache);
    }, SEARCH_DEBOUNCE_MS);
  }

  function getDiscoveryItems(response) {
    const seen = new Set();
    const items = (response?.Items ?? response?.items ?? [])
      .filter(item => {
        const type = item.Type ?? item.type;
        const isStub = (item.Tags ?? item.tags ?? []).includes(STUB_TAG);
        if (type !== 'MusicArtist' && !(isStub && (type === 'MusicAlbum' || type === 'Audio'))) return false;
        const id = normalizeItemId(item.Id ?? item.id);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    const discoveryArtistNames = new Set(items
      .filter(item => item.Type === 'MusicArtist' && (item.Tags ?? []).includes(STUB_TAG))
      .map(item => (item.Name ?? '').trim().toLocaleLowerCase()));
    return items.filter(item => item.Type !== 'MusicArtist'
      || (item.Tags ?? []).includes(STUB_TAG)
      || !discoveryArtistNames.has((item.Name ?? '').trim().toLocaleLowerCase()));
  }

  async function searchItems(api, query, source) {
    const params = new URLSearchParams({
      searchTerm: query,
      recursive: 'true',
      limit: String(SEARCH_RESULT_LIMIT),
      fields: 'Tags,ProviderIds,MediaSources',
      mdiscoverSearch: 'true',
      mdiscoverSource: source,
    });
    ['MusicArtist', 'MusicAlbum', 'Audio'].forEach(type => params.append('includeItemTypes', type));
    return api.ajax({
      type: 'GET',
      url: api.getUrl('Items?' + params.toString()),
      dataType: 'json',
    });
  }

  function renderSearchError(query) {
    const section = getSearchSection();
    const items = section?.querySelector('.itemsContainer');
    if (!section || !items) return;
    section.dataset.query = query;
    section.classList.remove('mdiscover-search-pending');
    const message = document.createElement('div');
    message.className = 'mdiscover-search-error';
    message.textContent = 'Search is temporarily unavailable. Check your discovery source settings and connection. Select to retry.';
    message.tabIndex = 0;
    message.setAttribute('role', 'button');
    message.addEventListener('click', () => scheduleSearch(true, true));
    message.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') scheduleSearch(true, true);
    });
    items.replaceChildren(message);
    renderedQuery = query;
    renderedCount = 0;
  }

  async function runSearch(query, generation, skipCache = false) {
    const api = getApi();
    if (!api) {
      console.warn('[JellyMusicDiscovery] Jellyfin ApiClient is unavailable; search was not run.');
      failedQuery = query;
      hideSearchLoading();
      renderSearchError(query);
      return;
    }
    if (!currentSearchResults()) {
      scheduledQuery = '';
      hideSearchLoading();
      return;
    }
    inFlightQuery = query;
    inFlightGeneration = generation;
    try {
      const userId = api.getCurrentUserId?.();
      const serverId = api.serverId?.();
      const sourceResponse = await api.ajax({ type: 'GET', url: api.getUrl('mdiscover/search-source'), dataType: 'json' });
      if (generation !== searchGeneration || !isSearchRoute() || getCurrentSearchQuery() !== query) return;
      const source = sourceResponse?.source ?? sourceResponse?.Source;
      if (source !== 'lidarr' && source !== 'deezer') throw new Error('Invalid music discovery search source.');
      const cacheKey = userId && serverId ? JSON.stringify([serverId, userId, source, query]) : null;
      const cacheEpoch = searchCacheEpoch;
      if (skipCache && cacheKey) searchCache.delete(cacheKey);
      let cached = !skipCache && cacheKey ? searchCache.get(cacheKey) : null;
      if (cached && Date.now() - cached.at >= SEARCH_CACHE_MS) {
        searchCache.delete(cacheKey);
        cached = null;
      }
      if (!cached) {
        searchLoadingGeneration = generation;
        showSearchLoading();
      }
      const response = cached?.response ?? await searchItems(api, query, source);
      const searchResultsNow = currentSearchResults();
      if (!searchResultsNow) {
        scheduledQuery = '';
        return;
      }
      const nativeItemIds = getNativeSearchItemIds(searchResultsNow);
      const items = getDiscoveryItems(response)
        .filter(item => item.Type !== 'MusicArtist'
          || (item.Tags ?? []).includes(STUB_TAG)
          || !nativeItemIds.has(normalizeItemId(item.Id)))
        .sort((first, second) => discoveryRelevanceScore(query, first) - discoveryRelevanceScore(query, second));
      if (generation !== searchGeneration || !isSearchRoute() || getCurrentSearchQuery() !== query) return;
      const requestableItems = items.filter(item => (item.Tags ?? []).includes(STUB_TAG));
      const cards = new Map();
      searchLoadingGeneration = 0;
      if (items.length === 0) {
        document.querySelector('#searchPage .' + SEARCH_SECTION_CLASS)?.remove();
      } else {
        const searchResults = currentSearchResults();
        if (!searchResults) {
          scheduledQuery = '';
          return;
        }
        const section = searchResults.querySelector('.' + SEARCH_SECTION_CLASS) ?? createSearchSection(searchResults);
        const container = section.querySelector('.itemsContainer');
        if (!container) throw new Error('Search result container is not available.');
        const fragment = document.createDocumentFragment();
        items.forEach((item, index) => {
          const id = normalizeItemId(item.Id);
          const card = createSearchCard(api, item, cached?.statuses.get(id) ?? null, !cached);
          card.dataset.index = String(index);
          cards.set(id, card);
          fragment.appendChild(card);
        });
        section.dataset.query = query;
        container.replaceChildren(fragment);
        section.classList.remove('mdiscover-search-pending');
      }
      renderedQuery = query;
      renderedCount = items.length;
      failedQuery = '';
      queueNativeSearchSync();
      const isCurrent = () => generation === searchGeneration && isSearchRoute() && getCurrentSearchQuery() === query;
      const statuses = cached?.statuses ?? await fetchLidarrStatuses(api, requestableItems, (batch, batchStatuses) => {
        batch.forEach(item => {
          const id = normalizeItemId(item.Id);
          const card = cards.get(id);
          if (card?.querySelector('.' + BUTTON_CLASS)?.dataset.lidarrState === 'checking') {
            setCardLidarrStatus(card, cacheEpoch === searchCacheEpoch ? batchStatuses.get(id) ?? null : null);
          }
        });
      }, isCurrent);
      if (generation !== searchGeneration || !isSearchRoute() || getCurrentSearchQuery() !== query) return;
      if (!cached && cacheKey && cacheEpoch === searchCacheEpoch
        && api.getCurrentUserId?.() === userId && api.serverId?.() === serverId
        && statuses.size === requestableItems.length) {
        searchCache.delete(cacheKey);
        searchCache.set(cacheKey, { at: Date.now(), response, statuses });
        while (searchCache.size > SEARCH_CACHE_LIMIT) searchCache.delete(searchCache.keys().next().value);
      }
    } catch (error) {
      if (generation !== searchGeneration) return;
      if (!currentSearchResults()) {
        scheduledQuery = '';
        return;
      }
      failedQuery = query;
      console.warn(`[JellyMusicDiscovery] Search failed for "${query}".`, error);
      renderSearchError(query);
    } finally {
      if (generation === searchGeneration) {
        searchLoadingGeneration = 0;
        hideSearchLoading();
      }
      if (inFlightGeneration === generation) {
        inFlightQuery = '';
        inFlightGeneration = 0;
        if (generation === searchGeneration && renderedQuery === query && renderedCount > 0
          && !document.querySelector('#searchPage .' + SEARCH_SECTION_CLASS)) scheduleSearch(true);
      }
    }
  }

  function handleSearchPageMutation() {
    if (!isSearchRoute()) return;
    scheduleSearch();
    if (inFlightQuery && searchLoadingGeneration === searchGeneration) showSearchLoading();
    queueNativeSearchSync();
    const query = getCurrentSearchQuery();
    if (renderedQuery === query && renderedCount > 0
      && !document.querySelector('#searchPage .' + SEARCH_SECTION_CLASS) && !inFlightQuery) {
      scheduleSearch(true);
    }
  }

  function observeSearchPage() {
    const page = document.querySelector('#searchPage');
    if (page === observedSearchPage) return;
    searchPageObserver?.disconnect();
    observedSearchPage = page;
    if (!page) return;

    searchPageObserver = new MutationObserver(handleSearchPageMutation);
    searchPageObserver.observe(page, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'data-src'],
    });
    handleSearchPageMutation();
  }

  const pageMountObserver = new MutationObserver(observeSearchPage);
  pageMountObserver.observe(document.body, { childList: true, subtree: true });

  document.addEventListener('input', event => {
    if (event.target instanceof Element && event.target.matches('#searchPage #searchTextInput')) {
      scheduleSearch();
    }
  });
  window.addEventListener('hashchange', () => {
    setTimeout(() => {
      if (!isSearchRoute()) cancelSearch();
      else scheduleSearch();
    }, 0);
  });

  installStyles();
  observeSearchPage();
})();
