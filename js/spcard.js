/*
 * Runs inside the PS5 music card before Sony's own code.
 *
 * Sony's card asks Sony's servers two things about Spotify: "is it linked?" and
 * "what should I show?". On a console without PSN those requests cannot succeed.
 * This script answers only those requests, in the format the card expects, with
 * content fetched from Spotify for the user signed in to the Spotify app.
 * Everything the card draws and plays stays Sony's own code.
 *
 * Privacy rules:
 *  - The Spotify token is sent to Spotify hosts only, and is never logged.
 *  - The placeholder PSN token never leaves the console: a request that carries
 *    it and is not answered here fails with the original sign-in error.
 */
(function (g) {
  'use strict';
  if (g.__spcard) return;
  try { install(g); } catch (e) { g.__spcard = g.__spcard || { failed: String(e) }; }

  function install(g) {

  var LOCAL = 'http://127.0.0.1:8098';
  var FAKE_PSN = 'spcard-no-psn';
  var GQL = 'https://api-partner.spotify.com/pathfinder/v1/query';
  var WEB = 'https://api.spotify.com/v1';
  var Q_HOME = ['homepage', '0427e081cb51fdc023d9b1c0e116e4f172d9f2ba3eac6afca413eecb946e8645'];
  var Q_LIBRARY = ['librarySection', 'cf30ae5396ce435a179a5c7367bcdbf8e8087d08aa59ccb87c92ab095907d19a'];
  var Q_LIST = ['playlistTrackList', '4c8971f3fa68a8a12c424c5dadc1482fb30c27a805165644d62882d5dbaf40e4'];
  var Q_ALBUM = ['albumTrackList', 'eb28035a4d402ad5700f169febb75a6f348e5ac7944ba1a480bd7e74e6747a4b'];
  var Q_ARTIST = ['artistByUri', '60ecef29c39bda2e8111a3d0c868e7826c8d14171ac9a2222ab7c398453c390b'];
  var Q_SHOW = ['showTrackList', '8492e7e6d4d9ce8134ed11ce278e4e2604766dadf14c6b78272fe862e6952d50'];
  var Q_USER = ['getUserId', 'bfb7d578d4029c96432714e0a9eecbce74823bd6a9b59d7ce251d583e02870e1'];

  var Q_SAVED = ['savedStatus', 'b5ebeaaa6d4562f43d6a7141310b4a5b79af37899d7945670222c6e8a0d4ed28'];
  var M_SAVE = ['curateItem', '843f3c2e6cbd6081ee9e99c084b8153a8f7b8a599c73bd281ba22912851bc24f'];
  var M_REMOVE = ['uncurateItem', 'b38b9c6780fd6aaac2cb81f5247be4410def61aac8a1042402111127211e3ed0'];

  var realFetch = g.fetch;
  var psnError = null;
  var S = g.__spcard = { version: 1, log: [], providers: [], second: 1000 };

  function log() {
    var line = [].slice.call(arguments).join(' ');
    S.log.push(line);
    if (S.log.length > 200) S.log.shift();
    if (S.onLog) try { S.onLog(line); } catch (e) {}
  }

  /* The payload's server on this console. The key keeps web pages from using it. */
  function local(p, body) {
    var init = { headers: { 'X-Spcard': '@SPCARD_KEY@' } };
    if (body != null) { init.method = 'POST'; init.body = body; init.headers['Content-Type'] = 'text/plain'; }
    return within(realFetch.call(g, LOCAL + p, init), 3000, 'payload');
  }

  function path(o, p) {
    p = p.split('.');
    for (var i = 0; i < p.length && o != null; i++) o = o[p[i]];
    return o == null ? undefined : o;
  }

  function within(promise, ms, what) {
    return new Promise(function (ok, bad) {
      var t = setTimeout(function () { bad(new Error(what + ' timed out')); }, ms);
      promise.then(function (v) { clearTimeout(t); ok(v); }, function (e) { clearTimeout(t); bad(e); });
    });
  }

  /* ---- Spotify session: {token, user, expires}, or null when nobody is signed in ---- */

  var session = null, pending = null;

  function getSession(force) {
    if (!force && session && session.expires > Date.now() + 30000) return Promise.resolve(session);
    if (pending) return pending;
    var i = 0;
    function next() {
      var p = S.providers[i++];
      if (!p) return null;
      return Promise.resolve().then(p.get).then(function (r) {
        if (!r || !r.token) return next();
        return { token: r.token, user: r.user || '', expires: Date.now() + (r.expiresIn || 3600) * 1000 };
      }, function (e) { log('session', p.name, 'failed:', e && e.message); return next(); });
    }
    pending = Promise.resolve(next()).then(function (s) {
      if (!s || s.user) return s;
      return gqlWith(s.token, Q_USER, {}).then(function (d) {
        s.user = path(d, 'me.profile.id') || '';
        return s.user ? s : null;
      });
    }).then(function (s) {
      pending = null; session = s;
      if (pagesUser && pagesUser !== (s && s.user)) dropPages();
      pagesUser = s && s.user;
       log('session', s ? 'ready' : 'none');
      return s;
    }, function (e) { pending = null; session = null; throw e; });
    return pending;
  }

  /* ---- Spotify requests ---- */

  function httpError(r, what) { var e = new Error(what + ' answered ' + r.status); e.status = r.status; return e; }

  function spotify(url, token, init) {
    init = init || {};
    init.headers = Object.assign({ Accept: 'application/json', 'App-Platform': 'browser', Authorization: 'Bearer ' + token }, init.headers);
    return within(realFetch.call(g, url, init), 12000, 'Spotify').then(function (r) {
      if (!r.ok) throw httpError(r, 'Spotify');
      return r.json();
    });
  }

  function gqlWith(token, q, variables, change) {
    var ext = { persistedQuery: { version: 1, sha256Hash: q[1] } }, url = GQL, init = null;
    if (change) init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operationName: q[0], variables: variables, extensions: ext }) };
    else url += '?operationName=' + q[0] + '&variables=' + encodeURIComponent(JSON.stringify(variables)) + '&extensions=' + encodeURIComponent(JSON.stringify(ext));
    return spotify(url, token, init).then(function (j) {
      if (!j || !j.data) throw new Error(q[0] + ': ' + (path(j, 'errors.0.message') || 'no data'));
      return j.data;
    });
  }

  function authed(run) {
    return getSession().then(function (s) {
      if (!s) throw new Error('no Spotify session');
      return run(s.token).catch(function (e) {
        if (e.status !== 401) throw e;
        return getSession(true).then(function (n) { if (!n) throw e; return run(n.token); });
      });
    });
  }
  function gql(q, v, change) { return authed(function (t) { return gqlWith(t, q, v, change); }); }
  function web(p) { return authed(function (t) { return spotify(WEB + p, t); }); }

  /* ---- Spotify data to plain items: {uri, name, type, image, total, artists, duration, explicit, playable} ---- */

  function pickImage(sources) {
    var best = null, score = Infinity;
    (sources || []).forEach(function (s) {
      var w = s.width || s.maxWidth || 300, d = Math.abs(w - 300);
      if (s.url && d < score) { best = s.url; score = d; }
    });
    return best;
  }

  function uriType(uri) {
    if (/^spotify:(user:[^:]+:)?collection(:|$)/.test(uri)) return /your-episodes/.test(uri) ? 'episodes' : 'liked';
    var m = /^spotify:(?:user:[^:]+:)?(playlist|album|artist|show|track|episode):/.exec(uri || '');
    return m ? m[1] : null;
  }

  function fromEntity(e, typed) {
    if (!e || !e.uri) return null;
    var id = e.identityTrait || {}, type = uriType(e.uri);
    if (!type || !id.name) return null;
    var names = (path(id, 'contributors.items') || []).map(function (a) { return a.name; }).filter(Boolean);
    var owner = path(typed, 'data.ownerV2.data.name');
    return {
      uri: e.uri, name: id.name, type: type,
      image: pickImage(path(e, 'visualIdentityTrait.squareCoverImage.image.data.sources')),
      total: path(typed, 'data.content.totalCount'),
      artists: names.length ? names : owner ? [owner] : [],
      description: id.description || '',
      duration: path(e, 'consumptionExperienceTrait.duration.seconds'),
      explicit: (path(e, 'consumptionExperienceTrait.contentRatings') || []).indexOf('EXPLICIT') >= 0,
      playable: path(e, 'playability.playable') !== false
    };
  }

  function shelvesFromHome(d) {
    return (path(d, 'home.sectionContainer.sections.items') || []).map(function (s, i) {
      return {
        id: s.uri || 'home-' + i,
        name: path(s, 'data.title.text') || path(s, 'data.title.transformedLabel') || '',
        items: (path(s, 'sectionItems.items') || []).map(function (x) { return fromEntity(path(x, 'entity.data'), x.content); }).filter(Boolean)
      };
    }).filter(function (s) { return s.name && s.items.length; });
  }

  function itemsFromLibrary(d) {
    return (path(d, 'me.libraryV3.items') || []).map(function (x) {
      var e = path(x, 'itemV2.data');
      return fromEntity(e, e && e.typedEntity);
    }).filter(Boolean);
  }

  function fromWebPlaylist(p) {
    return p && p.uri ? { uri: p.uri, name: p.name, type: 'playlist', image: pickImage(p.images), total: path(p, 'tracks.total'), artists: [path(p, 'owner.display_name')].filter(Boolean), playable: true } : null;
  }
  function fromWebTrack(t, album) {
    if (!t || !t.uri) return null;
    return { uri: t.uri, name: t.name, type: t.type || 'track', image: pickImage(path(t, 'album.images') || path(album, 'images')),
      artists: (t.artists || []).map(function (a) { return a.name; }), duration: Math.round((t.duration_ms || 0) / 1000), explicit: !!t.explicit, playable: t.is_playable !== false };
  }

  /* Shelves older than HOME_TTL are still shown at once, up to HOME_STALE, while new ones load for the next time. */
  var HOME_TTL = 5 * 60 * 1000, HOME_STALE = 30 * 60 * 1000, homeCache = null, homeLoad = null;
  var SAVED_FOR = 3 * 24 * 3600 * 1000, savedTried = false;
  var LIBRARY_ID = 'your-playlists';

  function loadShelves() {
    var c = homeCache, late = c ? Date.now() - c.expires : 0;
    if (c && c.saved) return Promise.resolve(c.shelves);
    if (!c && !savedTried) { savedTried = true; return savedOrNew(); }
    if (!c || c.user !== (session && session.user) || late >= HOME_STALE) return refreshShelves();
    if (late >= 0) refreshShelves().catch(function (e) { log('refresh:', e.message); });
    return Promise.resolve(c.shelves);
  }

  /* Starting the player and signing in takes seconds. Until then the first opening shows the
     shelves of the last time, which the payload keeps. New ones load meanwhile. */
  function savedOrNew() {
    var fresh = refreshShelves();
    fresh.catch(function () { if (homeCache && homeCache.saved) homeCache = null; });
    return local('/shelves').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.user || !d.shelves || !d.shelves.length || Math.abs(Date.now() - d.at) > SAVED_FOR) return fresh;
      return (session ? Promise.resolve(session.user) : savedLogin().then(function (l) { return l && l.canonical_username; })).then(function (user) {
        if (user !== d.user) return fresh;
        d.shelves.forEach(function (s) { s.items.forEach(function (i) { if (i.type === 'album' && i.total != null && counts[i.uri] == null) counts[i.uri] = i.total; }); });
        if (!homeLoad) return fresh; /* the new ones were quicker */
        homeCache = { shelves: d.shelves, user: d.user, expires: 0, saved: true };
        log('showing the saved shelves');
        return d.shelves;
      });
    }).catch(function () { return fresh; });
  }

  function saveShelves(shelves) {
    if (!session || !session.user) return;
    /* Spotify sends whole biographies as descriptions. The start is enough here. */
    var small = shelves.map(function (s) {
      return { id: s.id, name: s.name, items: s.items.map(function (i) {
        return i.description && i.description.length > 200 ? Object.assign({}, i, { description: i.description.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '') + '\u2026' }) : i;
      }) };
    });
    var text = JSON.stringify({ user: session.user, at: Date.now(), shelves: small });
    if (text.length > 80000) return; /* the payload takes 256 KB, and a character can need three bytes */
    local('/shelves', text).catch(function () {});
  }

  /* Requests that come while the shelves are loading share that load. */
  function refreshShelves() {
    if (homeLoad) return homeLoad;
    var mine = homeLoad = fetchShelves().then(function (shelves) {
      if (homeLoad === mine) { homeLoad = null; homeCache = { shelves: shelves, user: session && session.user, expires: Date.now() + HOME_TTL }; }
      return shelves;
    }, function (e) { if (homeLoad === mine) homeLoad = null; throw e; });
    return mine;
  }

  /* Also keeps a load that is still running from bringing the old content back. */
  function dropCaches() { homeCache = homeLoad = null; savedTried = false; dropPages(); }

  function fetchShelves() {
    var zone = 'UTC';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone; } catch (e) {}
    var library = gql(Q_LIBRARY, { offset: 0, limit: 50, sortOrderId: 'Custom Order', filterIds: ['Playlists'] }).then(itemsFromLibrary)
      .catch(function (e) { log('library:', e.message); return web('/me/playlists?limit=50').then(function (j) { return (j.items || []).map(fromWebPlaylist).filter(Boolean); }); })
      .catch(function (e) { log('playlists:', e.message); return null; });
    var home = gql(Q_HOME, { offset: 0, limit: 8, sectionItemLimit: 20, timeZone: zone, endUserIntegration: 'INTEGRATION_TV_APP', facet: '' }).then(shelvesFromHome)
      .catch(function (e) { log('home:', e.message); return null; });
    return Promise.all([library, home]).then(function (r) {
      if (!r[0] && !r[1]) throw new Error('Spotify content unavailable');
      var shelves = [];
      if (r[0] && r[0].length) shelves.push({ id: LIBRARY_ID, name: S.libraryTitle || 'Your Playlists', items: r[0] });
      shelves = shelves.concat(r[1] || []);
      return addCounts(shelves).then(function () { if (r[0] && r[1]) saveShelves(shelves); return shelves; });
    });
  }

  /* Spotify's home has no track count for albums and shows, and Sony's card then shows "0 songs".
     Asks for the missing ones, a few at a time. Late answers still reach the cached shelves. */
  var counts = {}, COUNT_WAIT = 3000, COUNT_AT_ONCE = 8;

  function addCounts(shelves) {
    var missing = {}, uris, started = Date.now();
    shelves.forEach(function (s) { s.items.forEach(function (i) {
      if (i.total != null || (i.type !== 'album' && i.type !== 'show')) return;
      if (counts[i.uri] != null) i.total = counts[i.uri]; else (missing[i.uri] = missing[i.uri] || []).push(i);
    }); });
    uris = Object.keys(missing);
    if (!uris.length) return Promise.resolve();
    var failed = 0, asked = uris.length;
    function next() {
      var uri = uris.shift();
      if (!uri) return Promise.resolve();
      return loadTracks(uri, 0, 1).then(function (t) {
        if (t.total == null) { failed++; return; }
        counts[uri] = t.total;
        missing[uri].forEach(function (i) { i.total = t.total; });
      }, function () { failed++; }).then(next);
    }
    var lines = [];
    for (var n = 0; n < COUNT_AT_ONCE; n++) lines.push(next());
    var all = Promise.all(lines).then(function () { log('counts:', asked - failed, 'of', asked, 'in', Date.now() - started, 'ms'); });
    return within(all, COUNT_WAIT, 'counts').catch(function () {});
  }

  function lastPart(uri) { return uri.split(':').pop(); }

  /* Returns {items, total} for the tracks of a playlist, album or the liked songs. */
  function fromTrack(x) {
    x = x && x.track; if (!x || !x.uri) return null;
    return { uri: x.uri, name: x.name, type: 'track', image: pickImage(path(x, 'albumOfTrack.coverArt.sources')),
      artists: (path(x, 'artists.items') || []).map(function (a) { return path(a, 'profile.name'); }).filter(Boolean),
      explicit: path(x, 'contentRating.label') === 'EXPLICIT', playable: path(x, 'playability.playable') !== false };
  }

  function loadTracks(uri, offset, limit) {
    var type = uriType(uri);
    if (type === 'liked') return web('/me/tracks?limit=' + Math.min(limit, 50) + '&offset=' + offset).then(function (j) {
      return { items: (j.items || []).map(function (x) { return fromWebTrack(x.track); }).filter(Boolean), total: j.total };
    });
    if (type === 'album') return gql(Q_ALBUM, { uri: uri, offset: offset, limit: limit, excludeVideos: true }).then(function (d) {
      var t = path(d, 'albumUnion.tracksV2');
      if (!t) throw new Error('album not available');
      return { total: t.totalCount, items: (t.items || []).map(fromTrack).filter(Boolean) };
    });
    if (type === 'artist') return gql(Q_ARTIST, { uri: uri, includeTopTrackCoverArt: true }).then(function (d) {
      var t = path(d, 'artistUnion.discography.topTracks.items');
      if (!t) throw new Error('artist not available');
      t = t.map(fromTrack).filter(Boolean);
      return { total: t.length, items: t.slice(offset, offset + limit) };
    });
    if (type === 'show') return gql(Q_SHOW, { uri: uri, offset: offset, limit: limit, mediaType: 'AUDIO' }).then(function (d) {
      var t = path(d, 'podcastUnionV2.episodesV2'), show = path(d, 'podcastUnionV2.name');
      if (!t || !t.items) throw new Error('show not available');
      return { total: t.totalCount, items: t.items.map(function (x) {
        x = path(x, 'entity.data'); if (!x || !x.uri) return null;
        return { uri: x.uri, name: x.name, type: 'episode', image: pickImage(path(x, 'coverArt.sources')), artists: show ? [show] : [],
          explicit: path(x, 'contentRating.label') === 'EXPLICIT', playable: path(x, 'playability.playable') !== false };
      }).filter(Boolean) };
    });
    if (type !== 'playlist') return Promise.resolve({ items: [], total: 0 });
    return gql(Q_LIST, { uris: [uri], offset: offset, limit: limit, excludeVideos: true }).then(function (d) {
      var t = path(d, 'lists.0.items');
      if (!t) throw new Error('playlist not available');
      return { total: t.totalCount, items: (t.items || []).map(function (x) { var e = path(x, 'entity.data'); return fromEntity(e, e && e.typedEntity); }).filter(Boolean) };
    }).catch(function (e) {
      log('tracks:', e.message);
      return web('/playlists/' + lastPart(uri) + '/tracks?limit=' + Math.min(limit, 100) + '&offset=' + offset).then(function (j) {
        return { items: (j.items || []).map(function (x) { return fromWebTrack(x.track); }).filter(Boolean), total: j.total };
      });
    });
  }

  /* Track pages are kept for a minute, and the next page is loaded ahead, so scrolling and
     opening the same list again do not wait for Spotify. */
  var PAGE_TTL = 60 * 1000, pages = {}, pageCount = 0, pagesUser = null;

  function dropPages() { pages = {}; pageCount = 0; }

  function trackPage(uri, offset, limit, ahead) {
    var key = [uri, offset, limit].join(' '), hit = pages[key];
    if (!hit || hit.expires <= Date.now()) {
      if (pageCount >= 40) dropPages();
      if (!pages[key]) pageCount++;
      hit = pages[key] = { expires: Date.now() + PAGE_TTL, load: loadTracks(uri, offset, limit) };
      hit.load.catch(function () { if (pages[key] === hit) { delete pages[key]; pageCount--; } });
    }
    if (!ahead) hit.load.then(function (t) {
      if (t.items.length && t.total > offset + limit) trackPage(uri, offset + limit, limit, true);
    }, function () {});
    return hit.load;
  }

  /* ---- Plain items to the card's format ---- */

  /* Spotify's DJ has no song list: it picks songs while it plays. The card refuses to open a list of
     0 songs, so DJ is shown as a list of one row that starts it. */
  var DJ = 'spotify:playlist:37i9dQZF1EYkqdzj48dyYq';

  var CARD_TYPE = { liked: 'liked_songs_collection', episodes: 'episode_collection' };

  function card(item, contextUri, index) {
    var track = item.type === 'track' || item.type === 'episode';
    var out = {
      id: lastPart(item.uri), name: item.name, cardType: CARD_TYPE[item.type] || item.type,
      metadata: {
        artists: item.artists,
        partnerOffers: [{
          partnerName: 'spotify', contextUri: contextUri || item.uri, explicit: !!item.explicit, inLibrary: false,
          isPlayable: item.playable !== false, partnerDeepLink: item.uri
        }]
      }
    };
    if (track) out.metadata.partnerOffers[0].trackUri = item.uri;
    if (item.image) out.metadata.imagePrimary = { url: item.image };
    var total = item.uri === DJ ? 1 : item.total;
    if (total != null) out.total = out.songCount = total;
    if (item.duration) out.metadata.runLength = item.duration;
    if (item.description) out.metadata.descriptionShort = item.description;
    return out;
  }

  function homeCard(shelves) {
    return { partnerName: 'spotify', strands: shelves.map(function (s) {
      return { id: s.id, name: s.name, partnerName: 'spotify', cards: s.items.map(function (i) { return card(i); }) };
    }) };
  }

  function findItem(uri) {
    var hit = null;
    ((homeCache && homeCache.shelves) || []).some(function (s) { return s.items.some(function (i) { if (i.uri === uri) hit = i; return !!hit; }); });
    return hit;
  }

  var trackOrder = {}; /* context uri: its track uris by position, as far as the card has loaded them */
  var songs = {}, songCount = 0; /* track uri: what its playlist said about it */

  function remember(i) {
    if (songCount > 3000) { songs = {}; songCount = 0; }
    if (!songs[i.uri]) songCount++;
    songs[i.uri] = i;
  }

  /* Playlists and the liked songs start with a row that plays them shuffled. The card starts a song
     by its row number, which that extra row shifts, so every row of such a list carries its real
     position in its context address. wrapPlay takes the mark off again. */
  var MARK = '#spcard=', listTotals = {}, playHook = false;

  function hasShuffleRow(uri, total) { var type = uriType(uri); return playHook && total > 1 && (type === 'playlist' || type === 'liked'); }

  function shuffleRow(item, uri) {
    var row = card({ uri: uri, name: S.shuffleTitle || 'Shuffle play', type: 'track', image: item.image, artists: [S.shuffleText || 'Start with a random song'] }, uri + MARK + 'shuffle');
    row.id = 'spcard-shuffle';
    return row;
  }

  /* ---- The next songs, below the player ----
     Sony's player screen lists the playlist in its own order. Spotify's server knows what really
     comes next, queued songs and shuffled order included: up to 20 songs. */
  var NEXT = 'next:', refreshTimer = null;

  function nextSongs(sure) {
    var tries = 0;
    function go() {
      return Promise.all([player(), web('/me/player/queue')]).then(function (r) {
        var song = r[0] && r[0].srcUri, now = path(r[1], 'currently_playing.uri');
        var items = ((r[1] && r[1].queue) || []).map(function (t) { return fromWebTrack(t, t); }).filter(Boolean);
        /* Right after a song change the server can still be at the song before. */
        if (song && now !== song && ++tries < 6) return pause(400).then(go);
        if (song && now !== song && sure) return [];
        if (song && now !== song && items[0] && items[0].uri === song) items.shift();
        return items;
      });
    }
    return go();
  }

  /* Songs queued from this card that have not played yet, oldest first. */
  var queued = [];

  /* Spotify often plays another edition of the queued song, with an address of its own: "Alejami gwiazd" was
     queued as 6G7Y... and played as 01bG... The title and the artist stay the same. */
  function playsNow(song, data) {
    return song.uri === data.srcUri || (!!song.name && song.name === data.mediaName && String(data.artistName || '').indexOf((song.artists || [])[0] || '') >= 0);
  }

  /* After a single song only the queue is certain, so its list is made of the songs queued here. */
  function isSingle(i) { return !i.contextUri || uriType(i.contextUri) === 'track'; }

  function nextDetail(uri, sure, single) {
    var list = single ? Promise.resolve(queued.slice()) : nextSongs(sure);
    return list.then(function (items) {
      if (!items.length) return null;
      items.forEach(remember);
      var out = card(findItem(uri) || { uri: uri, name: '', type: uriType(uri) || 'playlist', artists: [] });
      out.name = S.nextTitle || 'Next up';
      out.partnerName = 'spotify';
      out.total = out.songCount = items.length;
      out.strands = [{ id: 'tracks', name: out.name, partnerName: 'spotify', total: items.length, cards: items.map(function (i, n) { return card(i, uri + MARK + NEXT + n + ':' + i.uri); }) }];
      return out;
    });
  }

  function sameStart(a, b) { return a.every(function (x, n) { return b[n] && b[n].uri === x.uri; }); }

  /* The menu shows the playlist beside the shelves, and Sony gives the player that same list. The next
     songs are therefore kept apart and only handed to the player screen: swapping the shared list
     made the menu's rows slide and scroll.
     `view`: the open player screen. `leaving`: one that is fading out. `own`: its list, {uri, rows}. The list is SHOWN songs long;
     `coming` has some more, so that it keeps its length. */
  var SHOWN = 15, coming = [], own = null, view = null, leaving = null, waiting = false, draws = 0, loads = 0, drawing = false;

  function mine(v) { var g = v.props && v.props.global, t = g && g.serviceType; return !!own && (t === undefined || t === SPOTIFY_SERVICE); }

  function redraw() { try { if (view) view.forceUpdate(); } catch (e) { log('player screen:', e.message); } }

  function showList(uri, tracks, single) {
    /* A list whose rows are the ones from below, unchanged, is taken for "first row deleted". Sony
       animates that, with the wrong song at the top meanwhile. A new number in every row avoids it. */
    draws++;
    coming = tracks;
    own = { uri: uri, single: single, rows: tracks.slice(0, SHOWN).map(function (x, n) { return Object.assign({}, x, { context: uri + MARK + NEXT + draws + '-' + n + ':' + x.uri }); }) };
    if (S.trace) log('list set:', own.rows.slice(0, 3).map(function (x) { return x.name; }).join(' | '), own.rows.length);
    waiting = false;
    redraw();
  }

  /* Resolves to {uri, tracks}; tracks is null if Spotify has nothing to show. */
  function loadNext(sure) {
    return player().then(function (i) {
      var uri = i && (i.contextUri || i.srcUri);
      if (!uri) return null;
      var single = isSingle(i);
      return nextDetail(uri, sure, single).then(function (d) {
        var toModel = d && findExport('getStrandCardsModel');
        return toModel ? toModel(d, 'playlist', '') : null;
      }).then(function (m) { return { uri: uri, single: single, tracks: m && Array.isArray(m.tracks) && m.tracks.length ? m.tracks : null }; });
    });
  }

  /* For looking into drawing problems, started by a probe only: reports the first rows as they are drawn. */
  function traceRows() {
    var c = S.req && S.req.c, n = 0;
    S.trace = true;
    for (var k in c) (function (x) {
      try {
        var real = x && x.jsx;
        if (typeof real !== 'function' || typeof x.jsxs !== 'function' || real.__spcard) return;
        x.jsx = function (type, props) {
          var m = props && /^track-list-tile-([0-3])$/.exec(props.testID);
          if (m) log('row', m[1], props.name);
          return real.apply(this, arguments);
        };
        x.jsx.__spcard = true;
        if (x.jsx !== real) n++;
      } catch (e) {}
    })(c[k] && c[k].exports);
    return n;
  }

  /* Every update redraws the rows, so the list is only replaced when it is wrong or got short.
     `moved`: the list already followed the song. The server can lag behind then, so an answer that
     disagrees has to come twice. */
  function refreshNext(wait, moved) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      if (!view || waiting) return;
      var n = ++loads;
      loadNext(true).then(function (a) {
        if (!view || waiting || n !== loads || !a) return;
        if (!a.tracks) {
          /* The last queued song after a single is playing. Its list goes away, so the focus leaves it first. */
          if (a.single && own) toTop();
          if (own && (a.single || own.uri !== a.uri)) { own = null; redraw(); }
          return;
        }
        var same = !!own && own.uri === a.uri && sameStart(own.rows, a.tracks);
        if (!same && moved) return refreshNext(1200, false);
        if (same && own.rows.length === Math.min(SHOWN, a.tracks.length)) { coming = a.tracks; return; }
        showList(a.uri, a.tracks, a.single);
      }).catch(function (e) { log('next songs:', e.message); });
    }, wait);
  }

  /* The server needs a moment to learn about a change made here, so it is asked twice. */
  function refreshTwice() { refreshNext(100); setTimeout(function () { refreshNext(0); }, 1500); }

  /* Nothing is drawn below the player until its list is there, instead of the playlist's rows. */
  function hidden(list) { return waiting && list.props.testID === 'player-tracklist'; }

  /* Asks for the list of a player that is opening. After a press in a playlist this has to wait for
     the song to change. Without an answer the player shows Sony's list. */
  var openTimer = null;
  function loadSoon(wait) {
    waiting = true;
    clearTimeout(openTimer);
    openTimer = setTimeout(function () { openTimer = null; loadNow(); }, wait);
  }
  function loadNow() {
    var n = ++loads;
    waiting = true;
    thisDevice().catch(function () {});
    return loadNext(false).catch(function (e) { log('next songs:', e.message); return null; }).then(function (a) {
      if (n !== loads) return;
      if (a && a.tracks) return showList(a.uri, a.tracks, a.single);
      waiting = false; own = null; redraw();
    });
  }

  /* The list moves up at once when the song changes; the server's answer then only fills its end. */
  var shuffleWas = null;
  function onPlayerEvent(name, data) {
    if (!data || data.serviceType !== SPOTIFY_SERVICE) return;
    if (name === 'shuffle') {
      if (shuffleWas !== null && shuffleWas !== data.shuffleMode) refreshTwice();
      shuffleWas = data.shuffleMode;
    }
    if (name !== 'trackChanged') return;
    var played = 0;
    queued.some(function (x, n) { if (playsNow(x, data)) played = n + 1; return played; });
    queued.splice(0, played);
    if (openTimer) return loadSoon(150);
    if (!view) { if (!leaving) own = null; return; }
    if (waiting) return;
    var at = -1;
    if (own) {
      if (own.single) at = played - 1;
      else coming.some(function (x, n) { if (x.uri === data.srcUri) at = n; return at >= 0; });
      if (at >= 0 && at + 1 < coming.length) showList(own.uri, coming.slice(at + 1), own.single);
    }
    refreshNext(at < 0 ? 100 : 400, at >= 0);
  }

  function findExport(name) {
    var c = S.req && S.req.c;
    if (c) for (var k in c) { var x = c[k] && c[k].exports; try { if (x && Object.prototype.hasOwnProperty.call(x, name) && typeof x[name] === 'function') return x[name]; } catch (e) {} }
    return null;
  }

  /* The music page is wrapped by this helper before it is exported, which is where it can be reached. */
  function watchPage(x) {
    var real = x && x.withGlobalContext;
    if (typeof real !== 'function' || real.__spcard) return;
    x.withGlobalContext = function (Page) {
      try { hookPage(Page && Page.prototype); hookPlayer(Page && Page.prototype); } catch (e) { log('player list:', e.message); }
      return real.apply(this, arguments);
    };
    x.withGlobalContext.__spcard = true;
  }

  function watchView(v) {
    var st = v.state, list = st && st.getTracklistModel, target = st && st.getTargetContext, more = v.loadNextPage;
    if (v.__spcard || typeof list !== 'function' || typeof target !== 'function') return;
    v.__spcard = true;
    st.getTracklistModel = function () { var m = list.apply(this, arguments); return mine(v) ? Object.assign({}, m, { tracklistModel: own.rows }) : m; };
    st.getTargetContext = function () { var c = target.apply(this, arguments); return mine(v) ? Object.assign({}, c, { contextName: S.nextTitle || 'Next up', contextTotal: own.rows.length }) : c; };
    /* Sony draws no list for a single song. Only answered differently while drawing: going back asks the same. */
    var has = v.hasTrackContentByServiceType;
    v.hasTrackContentByServiceType = function () { return has.apply(this, arguments) || (drawing && mine(v) && own.single); };
    /* At its end Sony would load more of the playlist, into the shared list. */
    v.loadNextPage = function () { return mine(v) ? Promise.resolve() : more.apply(this, arguments); };
    /* It keeps its list while it fades out, but the next press already belongs to a new player. */
    var back = v.onHandleBack;
    if (typeof back === 'function') v.onHandleBack = function () {
      var r = back.apply(this, arguments);
      if (r !== false && view === v) { stop(); view = null; leaving = v; }
      return r;
    };
  }

  function stop() { loads++; waiting = false; clearTimeout(openTimer); openTimer = null; clearTimeout(refreshTimer); }

  /* The player screen. */
  function hookPlayer(proto) {
    var shown = proto && proto.componentDidMount, gone = proto && proto.componentWillUnmount, draw = proto && proto.render;
    if (typeof shown !== 'function' || typeof proto.focusPlayer !== 'function' || typeof draw !== 'function' || shown.__spcard) return;
    proto.render = function () {
      var g = this.props && this.props.global;
      try {
        watchView(this);
        /* Its list only looks at its songs again when this number changes. */
        this.state.refreshTracklist = ((g && g.refreshTracklist) || 0) * 10000 + (mine(this) ? draws : 0);
      } catch (e) { log('player screen:', e.message); }
      drawing = true;
      try { return draw.apply(this, arguments); } finally { drawing = false; }
    };
    proto.componentDidMount = function () {
      var g = this.props && this.props.global, t = g && g.serviceType !== undefined ? g.serviceType : this.state && this.state.serviceType;
      view = this;
      if (leaving && !waiting) own = null;
      leaving = null;
      if (t === SPOTIFY_SERVICE && !own && !waiting) { loadNow(); redraw(); }
      return shown.apply(this, arguments);
    };
    proto.componentDidMount.__spcard = true;
    proto.componentWillUnmount = function () {
      if (view === this) { stop(); view = own = null; }
      if (leaving === this) { leaving = null; if (!view && !openTimer && !waiting) own = null; }
      if (gone) return gone.apply(this, arguments);
    };
    S._test.player = proto;
    log('player screen found');
  }

  function toTop() { try { if (view) view.focusPlayer(); } catch (e) { log('player screen:', e.message); } }

  /* The music page, which opens the player. */
  function hookPage(proto) {
    var build = proto && proto.buildTracklistForPlayer, show = proto && proto.showFullPlayerViaContext;
    if (typeof build !== 'function' || typeof show !== 'function' || build.__spcard) return;
    proto.buildTracklistForPlayer = function (what) {
      var r = build.apply(this, arguments);
      /* Opening the player from the mini player waits for this; only that call has a picture. */
      if (view || !what || what.serviceType !== SPOTIFY_SERVICE || !('image_url' in what)) return r;
      return Promise.all([r, loadNow()]).then(function (v) { return v[0]; });
    };
    proto.buildTracklistForPlayer.__spcard = true;
    proto.showFullPlayerViaContext = function (context, service) {
      if (service === SPOTIFY_SERVICE && !view) { own = null; loadSoon(3000); }
      return show.apply(this, arguments);
    };
    S._test.page = proto;
    log('player list shows the next songs');
  }

  /* A press on one of those songs jumps to it the way Spotify's own apps do, so what comes after
     it stays. The command goes through Spotify's server to the device that is playing: this PS5. */
  var JUMP = 'https://spclient.wg.spotify.com/connect-state/v1/player/command/from/', device = null;

  function thisDevice() {
    if (device) return Promise.resolve(device);
    return web('/me/player').then(function (r) {
      device = path(r, 'device.id') || null;
      if (!device) throw new Error('Spotify does not see this device');
      return device;
    });
  }

  function jumpTo(uri) {
    var body = JSON.stringify({ command: { endpoint: 'skip_next', track: { uri: uri } } });
    function go() {
      return thisDevice().then(function (d) {
        return authed(function (t) { return spotify(JUMP + d + '/to/' + d, t, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body }); });
      });
    }
    return go().catch(function () { device = null; return go(); }).then(player).then(function (i) {
      if (!i) throw new Error('player is not running');
      log('jumped to a later song');
      return i;
    });
  }

  function listDetail(uri, offset, limit, opened) {
    var kind = uriType(uri);
    /* The song being played. A card without name and artists makes Sony's code keep the ones the
       player reported; empty ones would blank them. DJ's voice clips are spotify:media: addresses. */
    if (/^spotify:media:/.test(uri)) kind = 'track';
    if (kind === 'track' || kind === 'episode') {
      var song = songs[uri] || findItem(uri) || { uri: uri, type: kind }, one = Object.assign(card(song), { partnerName: 'spotify' });
      /* Shelves can hold single songs. Sony's card opens those as a list too. */
      if (opened) {
        one.total = one.songCount = 1;
        one.strands = [{ id: 'tracks', name: song.name, partnerName: 'spotify', total: 1, cards: offset ? [] : [card(song, uri)] }];
      }
      return Promise.resolve(one);
    }
    if (uri === DJ) {
      var dj = findItem(uri) || { uri: uri, name: 'DJ', type: 'playlist', artists: [] }, whole = Object.assign(card(dj), { partnerName: 'spotify' });
      var go = card({ uri: uri, name: S.djTitle || 'Start DJ', type: 'track', image: dj.image, artists: [S.djText || 'Spotify picks the songs'] });
      go.id = 'spcard-dj';
      whole.strands = [{ id: 'tracks', name: dj.name, partnerName: 'spotify', total: 1, cards: offset ? [] : [go] }];
      return Promise.resolve(whole);
    }
    return trackPage(uri, offset, limit).then(function (t) {
      /* The card stops loading once it has as many rows as there are songs. With the extra row that
         would leave out a last page of one song, so that song comes along with this page. */
      if (!hasShuffleRow(uri, t.total) || t.total !== offset + limit + 1) return t;
      return trackPage(uri, offset + limit, limit).then(function (last) { return { total: t.total, items: t.items.concat(last.items) }; });
    }).then(function (t) {
      var marked = hasShuffleRow(uri, t.total);
      listTotals[uri] = t.total;
      var order = trackOrder[uri] = trackOrder[uri] || [];
      t.items.forEach(function (i, n) { order[offset + n] = i.uri; remember(i); });
      var item = findItem(uri) || { uri: uri, name: '', type: kind || 'playlist', artists: [] };
      if (!item.image && t.items[0]) item = Object.assign({}, item, { image: t.items[0].image });
      var out = card(item);
      out.total = out.songCount = t.total;
      out.strands = [{ id: 'tracks', name: item.name, partnerName: 'spotify', total: t.total, cards: t.items.map(function (i, n) { return card(i, marked ? uri + MARK + (offset + n) : uri); }) }];
      if (marked && !offset) out.strands[0].cards.unshift(shuffleRow(item, uri));
      out.partnerName = 'spotify';
      return out;
    });
  }

  /* ---- Requests answered here instead of by Sony ---- */

  function reply(status, body, url) {
    var text = body == null ? '' : JSON.stringify(body);
    var r = {
      ok: status >= 200 && status < 300, status: status, statusText: '', url: url, type: 'default', redirected: false, bodyUsed: false,
      headers: { get: function (k) { return String(k).toLowerCase() === 'content-type' ? 'application/json' : null; }, has: function (k) { return String(k).toLowerCase() === 'content-type'; },
        forEach: function (f) { f('application/json', 'content-type'); }, map: { 'content-type': 'application/json' } },
      json: function () { try { return Promise.resolve(JSON.parse(text)); } catch (e) { return Promise.reject(e); } },
      text: function () { return Promise.resolve(text); },
      clone: function () { return reply(status, body, url); }
    };
    return r;
  }

  function query(url) {
    var out = {};
    (url.split('?')[1] || '').split('#')[0].split('&').forEach(function (p) {
      if (!p) return;
      var i = p.indexOf('=');
      out[decodeURIComponent(i < 0 ? p : p.slice(0, i))] = i < 0 ? '' : decodeURIComponent(p.slice(i + 1).replace(/\+/g, ' '));
    });
    return out;
  }

  var NOT_LINKED = { error: { code: 1064968, message: 'Not linked' } };

  /* Returns null for a request that is not about Spotify, otherwise a promise of {status, body}. */
  function answer(url, method) {
    var m = /^https:\/\/[^\/?#]+\.playstation\.net(\/api\/[^?#]*)/.exec(url);
    if (!m) return null;
    var p = m[1], q = query(url), n;
    n = /\/connectAccount\/v\d+\/users\/[^\/]+\/partners\/spotify\/(link|token)$/.exec(p);
    if (n) {
      if (method !== 'GET') return Promise.resolve({ status: 403, body: NOT_LINKED });
      return (n[1] === 'link' ? knownUser() : getSession()).then(function (s) {
        if (!s) return { status: 404, body: NOT_LINKED };
        return { status: 200, body: n[1] === 'token' ? { accessToken: s.token } : { accountId: 'me', partnerAccountId: s.user, partnerId: 'spotify' } };
      });
    }
    /* The card treats the user as signed out when it cannot get this list. */
    if (/\/connectAccount\/v\d+\/countryConfig\/[A-Za-z]{2}$/.test(p) && method === 'GET') return Promise.resolve({ status: 200, body: { partners: ['spotify', 'twitch', 'youtube'] } });
    if (p.indexOf('/api/music/v2/mc/') !== 0) return null;
    /* Asked once for "apple,spotify". Without it every press in the card opens Sony's account linking. */
    if (/\/mc\/me\/partner\/profile$/.test(p) && method === 'GET') return knownUser().catch(function () { return null; }).then(function (s) {
      /* The card is about to ask for the shelves. Only with a running player: this must not start one. */
      if (s && s.token) loadShelves().catch(function () {});
      return { status: 200, body: { apple: { partner: 'apple', linked: false }, spotify: { partner: 'spotify', linked: !!s, explicitSettings: false } } };
    });
    var partner = q.partner || q.partnerName || q.partnerId;
    if (partner && partner !== 'spotify') return null;
    if (/\/mc\/homeCard$/.test(p)) return partner === 'spotify' ? loadShelves().then(function (s) { return { status: 200, body: homeCard(s) }; }) : null;
    if (/\/mc\/strands\//.test(p)) {
      if (partner !== 'spotify') return null;
      var id = decodeURIComponent(p.split('/').pop());
      return loadShelves().then(function (all) {
        var s = all.filter(function (x) { return x.id === id; })[0];
        if (!s) return { status: 404, body: {} };
        var from = +q.offset || 0;
        return { status: 200, body: { id: s.id, name: s.name, partnerName: 'spotify', total: s.items.length, cards: s.items.slice(from, from + (+q.limit || 25)).map(function (i) { return card(i); }) } };
      });
    }
    if (/\/mc\/cards\//.test(p)) {
      if (partner !== 'spotify' && !uriType(q.uri)) return null;
      return listDetail(q.uri, +q.offset || 0, +q.limit || 25, !!q.limit).then(function (b) { return { status: 200, body: b }; });
    }
    if (partner !== 'spotify') return null;
    if (/\/mc\/library$/.test(p)) {
      var ids = (q.ids || '').split(',').filter(Boolean);
      return (method === 'GET' ? inLibrary(q.type, ids) : setInLibrary(q.type, ids, method !== 'DELETE')).then(function (b) { return { status: 200, body: b }; });
    }
    return Promise.resolve({ status: 404, body: {} });
  }

  function itemUri(type, id) { return /^(track|album|playlist|artist|show|episode)$/.test(type) && /^[A-Za-z0-9]+$/.test(id) ? 'spotify:' + type + ':' + id : null; }

  /* Who is linked. With a remembered login this is known before the player has started. */
  function knownUser() {
    if (session) return getSession();
    return player().catch(function () { return null; }).then(function (i) {
      if (i || Date.now() - gaveUp < RETRY_AFTER) return getSession();
      return savedLogin().then(function (l) { return l ? { user: l.canonical_username } : getSession(); });
    });
  }

  /* {id: saved or not}, for the heart and the options menu. Unknown counts as not saved. */
  function inLibrary(type, ids) {
    var out = {}, uris = ids.map(function (id) { out[id] = false; return itemUri(type, id); }).filter(Boolean);
    if (!uris.length) return Promise.resolve(out);
    return gql(Q_SAVED, { uris: uris, useDistributionTraits: true }).then(function (d) {
      (d.lookupEntities || []).forEach(function (e) { if (e && e.uri) out[lastPart(e.uri)] = !!e.isCurated; });
      return out;
    }).catch(function (e) { log('saved state:', e.message); return out; });
  }

  /* Likes or unlikes, when the user presses that button. */
  function setInLibrary(type, ids, saved) {
    var uris = ids.map(function (id) { return itemUri(type, id); });
    if (!uris.length || uris.indexOf(null) >= 0) return Promise.reject(new Error('cannot save ' + type));
    return Promise.all(uris.map(function (uri) {
      return gql(saved ? M_SAVE : M_REMOVE, { uri: uri }, true).then(function (d) {
        if (!path(d, (saved ? 'curateItems' : 'uncurateItems') + '.responses.0.context')) throw new Error('Spotify did not save the change');
      });
    })).then(function () { if (type !== 'track') { dropCaches(); savedTried = true; } else dropPages(); return {}; });
  }

  g.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && (input.url || input.href) || String(input);
    var method = String(init && init.method || input && input.method || 'GET').toUpperCase();
    var a = null;
    try { a = answer(url, method); } catch (e) { log('answer:', e.message); a = Promise.resolve({ status: 502, body: {} }); }
    if (a) {
      var what = method + ' ' + url.split('?')[0].replace(/^https:\/\/[^\/]+/, ''), asked = Date.now();
      return a.then(function (r) { log(what, r.status, 'in', Date.now() - asked, 'ms'); return reply(r.status, r.body, url); },
        function (e) { log(what, 'failed:', e && e.message); return reply(502, { error: { message: 'Spotify unavailable' } }, url); });
    }
    if (carriesFake(init && init.headers) || carriesFake(input && input.headers)) return Promise.reject(psnError || new Error('not signed in'));
    return realFetch.apply(this === undefined ? g : this, arguments);
  };

  function carriesFake(h) {
    if (!h) return false;
    var v = typeof h.get === 'function' ? h.get('Authorization') : h.Authorization || h.authorization;
    return typeof v === 'string' && v.indexOf(FAKE_PSN) >= 0;
  }

  /* ---- PSN token: without PSN the card gives up before it sends any request ---- */

  function wrapToken(owner, name) {
    var real = owner && owner[name];
    if (typeof real !== 'function' || real.__spcard) return false;
    var wrapped = function () {
      return Promise.resolve(real.apply(this, arguments)).then(function (r) {
        if (r && r.accessToken) return r;
        return { accessToken: FAKE_PSN };
      }, function (e) { psnError = e; return { accessToken: FAKE_PSN }; });
    };
    wrapped.__spcard = true;
    try { owner[name] = wrapped; } catch (e) { return false; }
    return owner[name] === wrapped;
  }

  function nativeModules() {
    if (S.NM) return S.NM;
    var c = g.base_dll && g.base_dll.c;
    if (c) for (var k in c) { var x = c[k] && c[k].exports; if (x && x.NativeModules && x.NativeModules.VshNMPsnAccountModule) return (S.NM = x.NativeModules); }
    return g.nativeModuleProxy || null;
  }

  /* Webpack sets `require.m` while it starts. Catching that is how we reach the card's own modules. */
  function catchRequire(done) {
    Object.defineProperty(Function.prototype, 'm', { configurable: true, set: function (mods) {
      Object.defineProperty(this, 'm', { value: mods, writable: true, enumerable: true, configurable: true });
      if (Array.isArray(mods) || (mods && typeof mods === 'object')) S.req = this;
    } });
    Promise.resolve().then(function () { delete Function.prototype.m; done(); });
  }

  /* Without PSN, Sony's music page only says "You're not signed in", unless a USB drive is connected.
     This page alone is told that PSN is signed in; the other menus keep the real state. */
  function withoutPsn(Page, React) {
    return function (props) {
      var now = props && props.connectionStatus;
      if (now && now.signedIn === 'no' && now.connected !== 'no') props = Object.assign({}, props, { connectionStatus: Object.assign({}, now, { signedIn: 'yes' }) });
      return React.createElement(Page, props);
    };
  }

  /* The song list builds its Options menu here. Adds "Add to queue" above Sony's own entry. */
  function addQueueItem(List) {
    var proto = List && List.prototype, real = proto && proto.createContextMenuItems;
    if (typeof real !== 'function' || typeof proto.updateTracklistModel !== 'function' || real.__spcard) return false;
    proto.createContextMenuItems = function () {
      var list = this;
      return Promise.resolve(real.apply(list, arguments)).then(function (items) {
        try {
          var row = list.getTrackListDataFromRowIndex(list.focusedIndex), type = row && uriType(row.uri);
          if (row && row.serviceName === 'spotify' && row.id !== 'spcard-shuffle' && (type === 'track' || type === 'episode') && items && items[0]) {
            items.unshift(ReactLib.createElement(items[0].type, { label: S.queueTitle || 'Add to queue', disabled: row.isPlayable === false, testID: 'tracklist-option-add-to-queue',
              onPress: function () { addToQueue(row.uri); } }));
          }
        } catch (e) { log('options menu:', e.message); }
        return items;
      });
    };
    proto.createContextMenuItems.__spcard = true;
    var draw = proto.render;
    proto.render = function () { return hidden(this) ? null : draw.apply(this, arguments); };
    log('queue entry added to the song list');
    return true;
  }
  var ReactLib = null;

  /* DJ talks between songs. The player reports those clips ("Welcome" by "DJ X") without a cover,
     so they get the one of the DJ playlist. */
  function fillDj(i) {
    if (!i || i.contextUri !== DJ || i.coverArtUri) return i;
    var dj = findItem(DJ);
    return dj && dj.image ? Object.assign({}, i, { coverArtUri: dj.image }) : i;
  }

  /* Every event of the player passes through here on its way to the card. */
  function fillEvents(x) {
    var proto = x && x.BasePlayer && x.BasePlayer.prototype, real = proto && proto.emit;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.emit = function (name, data) { 
      var r = real.call(this, name, fillDj(data));
      try { onPlayerEvent(name, data); } catch (e) { log('next songs:', e.message); }
      return r;
    };
    proto.emit.__spcard = true;
  }

  function fillPlayInfo(media) {
    var real = media && media.GetCurrentPlayInfo;
    if (typeof real !== 'function' || real.__spcard) return;
    function filled() { return Promise.resolve(real.apply(media, arguments)).then(fillDj); }
    filled.__spcard = true;
    try { media.GetCurrentPlayInfo = filled; } catch (e) {}
  }

  /* The page loads when the user first opens it. Its module number differs between firmwares and it
     exports nothing but an unnamed component, so it is recognised by the styles it creates. */
  function watchMusicPage() {
    var m = S.req && S.req.m, c = S.req && S.req.c, React = null, styles = null, loading = [];
    if (!m || !c) return false;
    [g.base_dll && g.base_dll.c, c].forEach(function (cache) { for (var k in cache) {
      var x = cache[k] && cache[k].exports;
      try {
        if (!React && x && typeof x.createElement === 'function' && typeof x.useMemo === 'function' && !x.NativeModules) React = x;
        if (!styles && x && x.NativeModules && x.StyleSheet && typeof x.StyleSheet.create === 'function') styles = x.StyleSheet;
      } catch (e) {}
    } });
    if (!React || !styles) return false;
    ReactLib = React;
    for (var n in c) try { if (c[n] && c[n].exports) { watchPage(c[n].exports); fillEvents(c[n].exports); addQueueItem(c[n].exports.default); } } catch (e) {}
    var create = styles.create;
    function watched(o) {
      if (o && o.fcMusic && o.connectionStatus && loading.length) loading[loading.length - 1].music = true;
      return create.apply(this, arguments);
    }
    try { styles.create = watched; } catch (e) {}
    if (styles.create !== watched) return false;
    Object.keys(m).forEach(function (k) {
      var make = m[k];
      if (c[k] || typeof make !== 'function') return;
      m[k] = function (module) {
        var me = { music: false };
        loading.push(me);
        try { var r = make.apply(this, arguments); } finally { loading.pop(); }
        try { watchPage(module.exports); fillEvents(module.exports); addQueueItem(module.exports.default); } catch (e) {}
        if (me.music) {
          try { module.exports.default = withoutPsn(module.exports.default, React); log('music page opens without PSN'); }
          catch (e) { log('music page:', e.message); }
        }
        return r;
      };
    });
    return true;
  }

  catchRequire(function () {
    var ok = false, c = S.req && S.req.c;
    if (c) for (var k in c) {
      var x = c[k] && c[k].exports;
      try { if (x && x.Account && typeof x.Account.getAccessToken === 'function' && typeof x.Account.isSignedIn === 'function') ok = wrapToken(x.Account, 'getAccessToken') || ok; } catch (e) {}
    }
    var page = watchMusicPage();
    var nm = nativeModules();
    if (!ok && nm && nm.VshNMPsnAccountModule) ok = wrapToken(nm.VshNMPsnAccountModule, 'GetAccessToken');
    S.ready = ok;
    var plays = playHook = wrapPlay(nm && nm.VshNMMediaModule);
    fillPlayInfo(nm && nm.VshNMMediaModule);
    log('installed, token hook', ok ? 'ok' : 'MISSING', 'play hook', plays ? 'ok' : 'MISSING', 'page hook', page ? 'ok' : 'MISSING');
  });

  /* ---- Where the Spotify session comes from ---- */

  /* Spotify's own background player is already signed in. Ask it for a token the way Spotify's
     app does: register for its "web,play" events, then send a request.
     The player ignores SendMessageAsync. SendMessageSync blocks for good when the core name or
     source is wrong, so both are checked first and the name is never anything else. */
  var CORE = 'CustomMusicCore', TITLE = 'PPSA05688', SPOTIFY_SERVICE = 1;
  var CLIENT = '9b18101888dd42948afd0b8792122bec';
  /* The first list is what Spotify's app sends. Some logins are refused the third scope (-1400). */
  var SCOPES = ['umbrella-tv,user-personalized', 'umbrella-tv,user-personalized,client-authorization-universal'];
  var ASK_TOKEN = 22, TOKEN_EVENT = 18, PLAYER_WAIT = 4000;

  var events = null;
  function emitter() {
    if (events) return events;
    var c = g.base_dll && g.base_dll.c;
    if (c) for (var k in c) { var x = c[k] && c[k].exports; try { if (x && x.NativeModules && x.DeviceEventEmitter) return (events = x.DeviceEventEmitter); } catch (e) {} }
    return null;
  }

  /* Sends one request and resolves with what `pick` makes of an event (undefined = keep waiting). */
  function askPlayer(srcId, request, pick) {
    var cm = nativeModules().VshNMCustomMusicModule, em = emitter(), sub = null, reg = null;
    if (!cm || !em) return Promise.reject(new Error('no player channel'));
    request.msgId = 1 + Math.floor(Math.random() * 1e6);
    var answer = new Promise(function (ok, fail) {
      /* Any registration's event will do: the player keeps one listener, and both cards may ask at once. */
      sub = em.addListener(cm.onNotify, function (n) {
        var m; try { m = JSON.parse(n.message); } catch (e) { return; }
        if (!m) return;
        if (m.msgId === request.msgId && m.error) return fail(new Error('the Spotify player refused: ' + m.error + ' ' + JSON.stringify(m.payload)));
        var r;
        try { r = pick(m, m.msgId === request.msgId); } catch (e) { return fail(e); }
        if (r !== undefined) ok(r);
      });
    });
    answer.catch(function () {});
    function end() {
      if (sub) sub.remove();
      if (reg !== null) Promise.resolve(cm.UnregisterNotify(reg)).catch(function () {});
    }
    return within(Promise.resolve(cm.RegisterNotify(CORE, TITLE, 'web,play')).then(function (id) {
      reg = id;
      return cm.SendMessageSync(srcId, CORE, TITLE, JSON.stringify(request));
    }).then(function () { return answer; }), PLAYER_WAIT, 'the Spotify player').then(function (r) { end(); return r; }, function (e) { end(); throw e; });
  }

  function player() {
    var nm = nativeModules(), media = nm && nm.VshNMMediaModule;
    if (!media) return Promise.resolve(null);
    return Promise.resolve(media.GetCurrentPlayInfo({ serviceType: SPOTIFY_SERVICE })).then(function (i) {
      return i && i.result === 0 && i.serviceType === SPOTIFY_SERVICE && i.srcId > 0 ? i : null;
    });
  }

  var scopes = 0; /* the list that worked last */
  function askToken(i) {
    function go(n) {
      return askPlayer(i.srcId, { func: ASK_TOKEN, args: [CLIENT, SCOPES[n]] }, function (m) {
        var a = m.eventId === TOKEN_EVENT && m.eventArgs;
        if (a && a.error) { var e = new Error('no token for this login: ' + a.error); e.refused = true; throw e; }
        return a && a.accessToken ? { token: a.accessToken, expiresIn: a.expiresIn } : undefined;
      }).then(function (t) {
        if (n !== scopes) log('token: the', n ? 'longer' : 'shorter', 'scope list works');
        scopes = n;
        return t;
      });
    }
    /* Once more on failure. Refused: with the other list. Otherwise with the same one, because the
       other card's request may have replaced our registration. */
    var first = scopes;
    return go(first).catch(function (e) { return go(e.refused ? 1 - first : first); });
  }

  /* ---- Staying signed in after a restart ----
     The player forgets the user when it stops. Spotify's app keeps the player's own "remember me"
     login and hands it back at the next start. Without PSN the card has to do the same, so the
     payload keeps that login on the console. It is only ever given back to the player. */
  var SIGN_IN = 1, SIGNED_IN = 34, ASK_LOGIN = 38, LOGIN_EVENT = 16, RETRY_AFTER = 60000;
  var savedFor = null, gaveUp = 0;

  function savedLogin() {
    return local('/login').then(function (r) { return r.ok ? r.json() : null; }).then(function (l) { return l && l.canonical_username && l.credentials ? l : null; }, function () { return null; });
  }

  /* The player hands a login out once and then forgets it, so an empty answer is normal.
     Call this only after the player has given a token. The payload keeps a saved login of the
     same user until that one has failed. */
  function rememberLogin(i) {
    if (savedFor === i.srcId) return;
    savedFor = i.srcId;
    askPlayer(i.srcId, { func: ASK_LOGIN, args: [] }, function (m, ours) {
      if (ours && m.payload === false) throw new Error('already handed out');
      var a = m.eventId === LOGIN_EVENT && m.eventArgs;
      return a && a.canonical_username && a.credentials ? { canonical_username: a.canonical_username, credentials: a.credentials } : undefined;
    }).then(function (l) { return local('/login', JSON.stringify(l)); }).then(function (r) {
      if (!r.ok) throw new Error('not saved');
      log('login remembered, or kept the one that works');
    }).catch(function (e) { savedFor = null; log('remember login:', e.message); });
  }

  function pause(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }

  /* Tries `what` until it gives a value: `perSecond` times a second, for at least `times` seconds
     and at least `times` tries, so slow answers do not use up the chances. */
  function keepTrying(what, times, perSecond) {
    var end = Date.now() + (times - 1) * S.second, tries = 0;
    function next() {
      return what().catch(function (e) { lastTry = e && e.message; return null; }).then(function (r) {
        if (r || (++tries >= times && Date.now() >= end)) return r;
        return pause(S.second / (perSecond || 1)).then(next);
      });
    }
    return next();
  }
  var lastTry = ''; /* why the latest try failed, for the log */

  /* Starts the player without a song. It refuses an empty address, and this one plays nothing. */
  function startPlayer() {
    log('starting the player');
    return nativeModules().VshNMMediaModule.PlayMediaUri({ serviceType: SPOTIFY_SERVICE, username: '', token: '', uri: 'spotify:', offset: 0, offsetUri: '', playbackSource: 1, titleId: TITLE }).then(function (r) {
      if (r && r.result) throw new Error('the player did not start: ' + r.result);
      return keepTrying(player, 10, 5);
    }).then(function (i) {
      if (!i) throw new Error('the player did not start');
      return i;
    });
  }

  /* `running` is a player that is signed out or cannot get tokens, or null when there is none. */
  function restoreLogin(running) {
    if (Date.now() - gaveUp < RETRY_AFTER) return Promise.resolve(null);
    var began = Date.now();
    return savedLogin().then(function (l) {
      if (!l) { log(running ? 'no remembered login for the player' : 'player is not running'); return null; }
      return local('/start', '').then(function (r) {
        if (!r.ok) return null; /* the other card is doing it */
        return (running ? Promise.resolve(running) : startPlayer()).then(function (i) {
          log('player ready after', Date.now() - began, 'ms');
          return keepTrying(function () {
            return askPlayer(i.srcId, { func: SIGN_IN, args: [l.canonical_username, l.credentials] }, function (m, ours) { return ours || undefined; });
          }, 3);
        }).then(function (ok) { if (!ok) throw new Error('the player did not take the login'); log('login handed over after', Date.now() - began, 'ms'); });
      }).then(function () { return keepTrying(function () { return player().then(function (i) { return i ? askToken(i) : null; }); }, 12, 3); }).then(function (t) {
        if (!t) {
          local('/login-failed', '').catch(function () {});
          throw new Error('no token for the saved login (' + lastTry + ')');
        }
        log('signed in with the remembered login in', Date.now() - began, 'ms');
        return { token: t.token, expiresIn: t.expiresIn, user: l.canonical_username }; /* no need to ask who it is */
      }).catch(function (e) { gaveUp = Date.now(); log('restore login:', e.message); return null; });
    });
  }

  function signedOut(i) {
    return askPlayer(i.srcId, { func: SIGNED_IN, args: [] }, function (m, ours) { return ours ? { yes: m.payload === false } : undefined; }).then(function (r) { return r.yes; }, function () { return false; });
  }

  S.providers.push({ name: 'player', get: function () {
    return player().then(function (i) {
      if (!i) return restoreLogin(null);
      return askToken(i).then(function (t) {
        local('/seen', String(i.srcId)).catch(function () {});
        rememberLogin(i);
        return t;
      }, function (e) {
        return signedOut(i).then(function (yes) {
          if (!yes) { log('player:', e.message); return restoreLogin(i); }
          return local('/signed-out', String(i.srcId)).then(function (a) {
            if (!a.ok) return restoreLogin(i);
            log('signed out, login forgotten');
            return null;
          });
        });
      });
    });
  } });

  /* ---- Playing ----
     The console's own play call comes first. If it fails while the player is running, the song
     goes straight to the player in the form Spotify's app uses. */
  var PLAY_CONTEXT = 1, ENQUEUE = 2;

  function tell(text) { local('/toast', text).catch(function () {}); }

  /* The same request Spotify's own app sends for "Add to queue". */
  function addToQueue(uri) {
    var why = 'Could not add to queue. Play something first.';
    return player().then(function (i) {
      if (!i) throw new Error('player is not running');
      /* While DJ plays, the player accepts the song and then ignores it. */
      if (i.contextUri === DJ) { why = 'The queue is not available while DJ is playing.'; throw new Error('not while DJ plays'); }
      return askPlayer(i.srcId, { func: ENQUEUE, args: [uri], ns: 'play' }, function (m, ours) { return ours || undefined; }).then(function (r) { var song = songs[uri] || findItem(uri); if (song) queued.push(song); refreshTwice(); return r; });
    }).then(function () { log('added to the queue'); },
      function (e) { log('queue:', e.message); tell(why); });
  }

  /* A position to start from. Songs already known to be unavailable are avoided. */
  function randomPosition(uri) {
    var total = listTotals[uri] ? Promise.resolve(listTotals[uri]) : loadTracks(uri, 0, 1).then(function (t) { return t.total; });
    return total.catch(function () { return 0; }).then(function (n) {
      var order = trackOrder[uri] || [], at = 0;
      for (var tries = 0; tries < 20; tries++) {
        at = Math.floor(Math.random() * (n || 1));
        if (!songs[order[at]] || songs[order[at]].playable !== false) break;
      }
      return at;
    });
  }

  /* Uses the console's own command, like the shuffle button in the card. A player that has just
     started ignores it for a moment. */
  function shuffleOn(media) {
    return keepTrying(function () {
      return player().then(function (i) {
        if (!i) return null;
        if (i.shuffleMode === 1) return true;
        return Promise.resolve(media.PlayerCommand({ command: media.PlayerCommands.shuffleOnCommand, srcId: i.srcId, playbackSource: i.playbackSource })).then(function () { return null; });
      });
    }, 10, 2).then(function (on) { log(on ? 'shuffle is on' : 'shuffle did not turn on'); });
  }

  function handToPlayer(a) {
    return player().then(function (i) {
      if (!i) throw new Error('player is not running');
      var known = trackOrder[a.uri], at = a.offsetUri && known ? known.indexOf(a.offsetUri) : -1;
      var what = { contextUri: a.uri, trackIndex: at >= 0 ? at : (+a.offset || 0), startView: 'unknown' };
      if (a.offsetUri) what.trackUri = a.offsetUri;
      var request = { func: PLAY_CONTEXT, args: [what], ns: 'play' };
      return askPlayer(i.srcId, request, function (m, ours) { return ours || undefined; }).then(function () {
        return { result: 0, srcId: i.srcId, serviceType: SPOTIFY_SERVICE, playbackSource: a.playbackSource, uri: a.uri,
          offset: a.offset, offsetUri: a.offsetUri, titleId: a.titleId, coreName: a.coreName };
      });
    });
  }

  function wrapPlay(media) {
    var real = media && media.PlayMediaUri;
    if (typeof real !== 'function' || real.__spcard) return !!real;
    function wrapped(a) {
      var at = a && typeof a.uri === 'string' ? a.uri.indexOf(MARK) : -1;
      if (at >= 0) {
        var uri = a.uri.slice(0, at), where = a.uri.slice(at + MARK.length);
        if (where.indexOf(NEXT) === 0) {
          var song = where.slice(where.indexOf(':', NEXT.length) + 1);
          return jumpTo(song).then(function (i) {
            toTop();
            return { result: 0, srcId: i.srcId, serviceType: SPOTIFY_SERVICE, playbackSource: a.playbackSource, uri: uri, offset: 0, offsetUri: '', titleId: a.titleId, coreName: a.coreName };
          }, function (e) {
            log('jump:', e.message);
            toTop();
            return handToPlayer(Object.assign({}, a, { uri: uri, offset: 0, offsetUri: song }));
          });
        }
        if (where !== 'shuffle') return start(Object.assign({}, a, { uri: uri, offset: +where }));
        return randomPosition(uri).then(function (n) {
          log('shuffle play from', n);
          return start(Object.assign({}, a, { uri: uri, offset: n, offsetUri: '' }));
        }).then(function (r) { if (r && !r.result) shuffleOn(media); return r; });
      }
      return start(a);
    }
    function start(a) {
      var p = real.call(media, a);
      if (!a || a.serviceType !== SPOTIFY_SERVICE || !/^spotify:/.test(a.uri || '')) return p;
      function failed(why, finish) {
        log('play call failed:', why, 'title', a.titleId, 'offset', a.offset, 'source', a.playbackSource);
        return handToPlayer(a).then(function (r) { log('played through the player'); return r; }, function (e) { log('player:', e.message); return finish(); });
      }
      return Promise.resolve(p).then(function (r) {
        if (r && r.result) return failed('result ' + r.result, function () { return r; });
        log('play call ok');
        return r;
      }, function (e) { return failed((e && (e.code || '')) + ' ' + (e && e.message), function () { throw e; }); });
    }
    wrapped.__spcard = true;
    try { media.PlayMediaUri = wrapped; } catch (e) {}
    return media.PlayMediaUri === wrapped;
  }

  S.providers.push({ name: 'payload', get: function () {
    return local('/session').then(function (r) { return r.ok ? r.json() : null; });
  } });

  /* Development aid, active only while /data/spotify-card/dev exists on the console:
     runs dev/cmd.js whenever it changes and writes results to dev/out.txt. The PS5 cannot
     parse JavaScript at run time, so a command is a JSON list of steps:
       {"out": value}  {"set": "name", "to": value}  {"wait": ms}
     and a value may contain {"$": "path"}, {"call": "path", "args": []} (awaited),
     {"keys": value} and {"on": [steps]} (a callback that sees its argument as "arg"). */
  var lastCmd = null, id = Math.random().toString(36).slice(2, 6);

  function show(v) {
    var t;
    if (v instanceof Error || (v && v.message && !Object.keys(v).length)) t = 'ERROR ' + (v.code || '') + ' ' + v.message;
    else try { t = typeof v === 'string' ? v : JSON.stringify(v); } catch (e) { t = String(v); }
    return String(t).replace(/[A-Za-z0-9_\-.]{60,}/g, function (x) { return '<' + x.length + ' characters hidden>'; });
  }
  function out(v) { local('/dev', '[' + id + '] ' + show(v)).catch(function () {}); }

  function run(steps, vars) {
    function owner(p) { var i = p.lastIndexOf('.'); return i < 0 ? vars : look(p.slice(0, i)); }
    function look(p) { p = p.split('.'); var o = p[0] in vars ? vars : g; for (var i = 0; i < p.length; i++) { if (o == null) return undefined; o = o[p[i]]; } return o; }
    function value(x) {
      if (!x || typeof x !== 'object') return Promise.resolve(x);
      if (Array.isArray(x)) return Promise.all(x.map(value));
      if (typeof x.$ === 'string') return Promise.resolve(look(x.$));
      if (x.on) return Promise.resolve(function (arg) { run(x.on, Object.assign({}, vars, { arg: arg })); });
      if (x.keys) return value(x.keys).then(function (o) { var k = []; for (var n in o) k.push(n); return k.concat(Object.getOwnPropertyNames(o || {})).filter(function (n, i, l) { return l.indexOf(n) === i; }).sort().join(' '); });
      if (x.call) return value(x.args || []).then(function (a) {
        var f = look(x.call);
        if (typeof f !== 'function') throw new Error('not a function: ' + x.call);
        return f.apply(owner(x.call), a);
      });
      var names = Object.keys(x);
      return Promise.all(names.map(function (n) { return value(x[n]); })).then(function (v) { var o = {}; names.forEach(function (n, i) { o[n] = v[i]; }); return o; });
    }
    return steps.reduce(function (before, s) {
      return before.then(function () {
        if (s.wait) return new Promise(function (ok) { setTimeout(ok, s.wait); });
        return value('set' in s ? s.to : s.out).then(function (v) { if ('set' in s) vars[s.set] = v; else out((s.as ? s.as + ': ' : '') + show(v)); });
      }).catch(function (e) { out((s.as || s.set || 'step') + ' failed: ' + show(e)); });
    }, Promise.resolve());
  }

  /* Sony's card describes its own steps through DEBUG_LOG and DEBUG_WARN, silent in release builds. */
  function showCardLog() {
    var c = S.req && S.req.c, n = 0;
    if (c) for (var k in c) {
      var x = c[k] && c[k].exports;
      try { if (!x || typeof x.DEBUG_LOG !== 'function' || typeof x.DEBUG_WARN !== 'function') continue; } catch (e) { continue; }
      n++;
      if (x.DEBUG_LOG.__spcard) continue;
      ['DEBUG_LOG', 'DEBUG_WARN'].forEach(function (f) {
        x[f] = function () { try { S.onLog(f.slice(6) + ' ' + [].slice.call(arguments).map(show).join(' ').slice(0, 600)); } catch (e) {} };
        x[f].__spcard = true;
      });
    }
    if (!n) setTimeout(showCardLog, 2000);
    return n;
  }

  var cardLogOn = false;
  function dev() {
    local('/dev').then(function (r) { return r.ok ? r.text() : null; }).then(function (src) {
      if (src == null) return;
      if (!cardLogOn) { cardLogOn = true; showCardLog(); }
      if (src !== lastCmd) {
        lastCmd = src;
        var steps;
        try { steps = JSON.parse(src); } catch (e) { out(e); }
        if (steps) run(steps, { S: S, NM: nativeModules() }).then(function () { out('done'); });
      }
      setTimeout(dev, 1000);
    }, function () { setTimeout(dev, 5000); });
  }
  var born = Date.now();
  S.onLog = function (line) { local('/log', '[' + id + '] ' + ((Date.now() - born) / 1000).toFixed(2) + ' ' + line).catch(function () {}); };
  S.start = dev;
  S.run = run;
  setTimeout(dev, 500);

  S.nativeModules = nativeModules;
  S.getSession = getSession;
  S.forget = function () { session = null; dropCaches(); savedFor = null; gaveUp = 0; };
  S._test = { traceRows: traceRows, hidden: hidden, watchMusicPage: watchMusicPage, answer: answer, uriType: uriType, pickImage: pickImage };
  }
})(globalThis);
