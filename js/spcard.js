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

  var LOCAL = 'http://127.0.0.1:8947'; /* PORT in payload/server.h */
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

  /* Songs by address, with all artists. Spotify's app uses it for what plays next. */
  var Q_SONGS = ['getUpNextMetadataByUri', '6f6a5eb908f4fdab0fe633dbd46652ee7c749ecd53d16af4e81a5dde51852631'];
  var Q_PAGE = ['browsePageTraits', '6bb5e1017f9f929704b2a738c4cdb04078d82e74c211452a0c80d7aa11dad130'];
  var Q_SECTION = ['browseSectionTraits', 'c3ea84dd73eedf97b8e9136f521a59f38515f07f9fa3caf8c161e7ae05bf1d09'];
  var Q_SEARCH = ['search', '46f2a3c0108920e282396979b90d787780c9e8fb6bdeb2494c178453643d45b2'];

  var Q_SAVED = ['savedStatus', 'b5ebeaaa6d4562f43d6a7141310b4a5b79af37899d7945670222c6e8a0d4ed28'];
  var M_SAVE = ['curateItem', '843f3c2e6cbd6081ee9e99c084b8153a8f7b8a599c73bd281ba22912851bc24f'];
  var Q_CURATED = ['isCurated', 'd4bed28970202d46608241d81180101900e7c2b6801af189f0d30f91311c0261'];
  var Q_OWNER = ['playlistMetadata', '6ed7a4ebdd735b38e0980f4223e9dce7be9b61b840f4c24add2e438529ab4b07'];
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
      if (q === Q_LIBRARY && path(j, 'errors.0.message')) log('library:', j.errors[0].message);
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
    /* An episode belongs to its show, as in Spotify's app. Its contributor is the publisher, often an odd account name. */
    var show = type === 'episode' && path(id, 'contentHierarchyParent.identityTrait.name');
    if (show) names = [show];
    return {
      uri: e.uri, name: id.name, type: type,
      image: pickImage(path(e, 'visualIdentityTrait.squareCoverImage.image.data.sources')),
      total: path(typed, 'data.content.totalCount'),
      artists: names.length ? names : owner ? [owner] : [],
      description: id.description || '',
      duration: path(e, 'consumptionExperienceTrait.duration.seconds'),
      heard: path(e, 'progress.elapsedDuration.seconds'), done: path(e, 'progress.state') === 'COMPLETED', released: path(e, 'publishingMetadataTrait.firstPublishedAt.isoString'),
      explicit: (path(e, 'consumptionExperienceTrait.contentRatings') || []).some(function (r) { return r === 'EXPLICIT' || r === 'CONTENT_RATING_EXPLICIT'; }),
      playable: path(e, 'playability.playable') !== false
    };
  }

  function shelvesFromHome(d) {
    return (path(d, 'home.sectionContainer.sections.items') || []).map(function (s, i) {
      return {
        id: s.uri || 'home-' + i,
        name: path(s, 'data.title.text') || path(s, 'data.title.transformedLabel') || '',
        more: hasMore(path(s, 'sectionItems.totalCount'), (path(s, 'sectionItems.items') || []).length),
        items: (path(s, 'sectionItems.items') || []).map(function (x) { return fromEntity(path(x, 'entity.data'), x.content); }).filter(Boolean)
      };
    }).filter(function (s) { return s.name && s.items.length; });
  }

  /* The home has 10 items of each row, whatever is asked for. The rest comes from the row itself. Some rows say 0 for
     their size and still have more. What is there already stays first; without an answer the row stays as it is. */
  var ROW_MAX = 50;
  function hasMore(total, now) { return total === 0 || total > now; }
  function longerRows(shelves) {
    return firstPrefs().then(function () {
      return Promise.all(shelves.map(function (s) {
        if (!s.more || !/^spotify:section:/.test(s.id) || (!pref('podcasts') && isTalk(s))) return s;
        return within(gql(Q_SECTION, { sectionUri: s.id, sectionPagination: { offset: 0, limit: ROW_MAX } }), 2500, s.name).then(function (d) {
          var have = {};
          s.items.forEach(function (i) { have[i.uri] = true; });
          (path(d, 'browseSection.sectionItems.items') || []).forEach(function (x) {
            var i = fromEntity(path(x, 'contentV2.data'), x.content);
            if (i && !have[i.uri]) { have[i.uri] = true; s.items.push(i); }
          });
          return s;
        }).catch(function (e) { log('row:', e.message); return s; });
      }));
    });
  }
  function isTalk(s) { return s.items.length > 0 && s.items.every(function (i) { return i.type === 'show' || i.type === 'episode'; }); }

  /* null: Spotify answered with an error object instead of the library. The log gets types and counts, no names. */
  function itemsFromLibrary(d) {
    var page = path(d, 'me.libraryV3'), all = page && page.items, odd = {};
    if (!all) { log('library:', (page && page.__typename) || 'no answer', (page && page.message) || ''); return null; }
    var items = all.map(function (x) {
      var e = path(x, 'itemV2.data'), i = fromEntity(e, e && e.typedEntity);
      if (!i) odd[[path(x, 'itemV2.__typename'), e && e.__typename, path(e, 'typedEntity.__typename')].join('/')] = true;
      return i;
    }).filter(Boolean);
    log('library:', all.length, 'items,', items.length, 'usable,', items.filter(isPlaylist).length, 'playlists', Object.keys(odd).slice(0, 5).join(' '));
    return items;
  }
  function isPlaylist(i) { return i.type === 'playlist'; }

  function fromWebPlaylist(p) {
    return p && p.uri ? { uri: p.uri, name: p.name, type: 'playlist', image: pickImage(p.images), total: path(p, 'tracks.total'), artists: [path(p, 'owner.display_name')].filter(Boolean), playable: true } : null;
  }
  function fromWebTrack(t, album) {
    if (!t || !t.uri) return null;
    return { uri: t.uri, name: t.name, type: t.type || 'track', image: pickImage(path(t, 'album.images') || path(album, 'images')),
      artists: (t.artists || []).map(function (a) { return a.name; }), duration: Math.round((t.duration_ms || 0) / 1000), explicit: !!t.explicit, playable: t.is_playable !== false };
  }

  /* Shelves older than HOME_TTL are still shown at once, up to HOME_STALE, while new ones load for the next time.
     Older ones, up to SAVED_FOR, are only shown when the new ones take longer than HOME_WAIT or do not load at all. */
  var HOME_TTL = 5 * 60 * 1000, HOME_STALE = 30 * 60 * 1000, HOME_WAIT = 1500, homeCache = null, homeLoad = null;
  var SAVED_FOR = 3 * 24 * 3600 * 1000, savedTried = false;
  var LIBRARY_ID = 'your-playlists';

  function loadShelves() {
    var c = homeCache, late = c ? Date.now() - c.expires : 0;
    if (c && c.saved) return Promise.resolve(c.shelves);
    if (!c || c.user !== (session && session.user) || late >= SAVED_FOR) {
      if (savedTried) return refreshShelves();
      savedTried = true;
      homeCache = null;
      return savedOrNew();
    }
    if (late >= HOME_STALE) return within(refreshShelves(), HOME_WAIT, 'new shelves').catch(function (e) { log('showing the shelves from before:', e.message); return c.shelves; });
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
    /* Spotify sends whole biographies as descriptions. The start is enough here, and so are the first playlists. */
    var small = shelves.map(function (s) {
      return { id: s.id, name: s.name, items: s.items.slice(0, s.id === LIBRARY_ID ? PLAYLIST_PAGE : 20).map(function (i) {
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
      if (homeLoad === mine) { homeLoad = null; homeCache = { shelves: shelves, user: session && session.user, expires: Date.now() + HOME_TTL }; if (pref('playlistControl')) ownLists(); }
      return shelves;
    }, function (e) { if (homeLoad === mine) homeLoad = null; throw e; });
    return mine;
  }

  /* Also keeps a load that is still running from bringing the old content back. */
  function dropCaches() { homeCache = homeLoad = null; savedTried = false; dropPages(); }

  /* Spotify gives at most 50 playlists at a time, and says where the next ones start. A later page that does not
     load is left out. The limit keeps the menu's list at a sensible length. */
  var PLAYLIST_PAGE = 50, PLAYLIST_PAGES = 4;
  function allPages(load) {
    var all = null, left = PLAYLIST_PAGES;
    function go(offset) {
      return load(offset).then(function (page) {
        if (!page.items) return all;
        all = (all || []).concat(page.items);
        return page.next > offset && --left > 0 ? go(page.next) : all;
      }, function (e) { if (!offset) throw e; log('playlists from', offset + ':', e.message); return all; });
    }
    return go(0);
  }
  function libraryPage(offset) {
    return gql(Q_LIBRARY, { offset: offset, limit: PLAYLIST_PAGE, sortOrderId: 'Custom Order', filterIds: ['Playlists'] }).then(function (d) {
      return { items: itemsFromLibrary(d), next: path(d, 'me.libraryV3.pagingInfo.nextOffset') };
    });
  }
  function webPlaylistPage(offset) {
    return web('/me/playlists?limit=' + PLAYLIST_PAGE + '&offset=' + offset).then(function (j) {
      return { items: (j.items || []).map(fromWebPlaylist).filter(Boolean), next: j.next ? offset + PLAYLIST_PAGE : null };
    });
  }

  function fetchShelves() {
    var zone = 'UTC';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone; } catch (e) {}
    var library = allPages(libraryPage)
      .catch(function (e) { log('library:', e.message); return null; })
      .then(function (items) {
        if (items && items.some(isPlaylist)) return items;
        /* No playlists there: ask the other way, and keep what the library did have, such as Liked Songs. */
        return allPages(webPlaylistPage).then(function (more) {
          log('playlists:', more.length, 'from the second request');
          return (items || []).concat(more);
        }).catch(function (e) { log('playlists:', e.message); return items; });
      });
    var home = gql(Q_HOME, { offset: 0, limit: 8, sectionItemLimit: 20, timeZone: zone, endUserIntegration: 'INTEGRATION_TV_APP', facet: '' }).then(shelvesFromHome).then(longerRows)
      .catch(function (e) { log('home:', e.message); return null; });
    return Promise.all([library, home, playstationRows()]).then(function (r) {
      if (!r[0] && !r[1]) throw new Error('Spotify content unavailable');
      var shelves = [];
      if (r[0] && r[0].length) shelves.push({ id: LIBRARY_ID, name: S.libraryTitle || 'Your Playlists', items: r[0] });
      shelves = shelves.concat(r[1] || [], r[2]);
      return Promise.all([addCounts(shelves), addArtists(shelves)]).then(function () { if (r[0] && r[1]) saveShelves(shelves); return shelves; });
    });
  }

  /* The two rows that Sony's server puts between Spotify's own: playlists by PlayStation and Spotify's gaming page.
     Spotify does not let this login list what a profile has made, so PlayStation's playlists are named here. Their names,
     covers and songs are always Spotify's current ones, and one that is gone is left out. */
  var FEATURED_ID = 'spcard-featured', GAMING_ID = 'spcard-gaming', GAMING_PAGE = 'spotify:page:0JQ5DAqbMKFCfObibaOZbv';
  var FEATURED = ['2NoR0KhNZ8oZnC3HoNt2FV', '6BV8hf92jHN7q1t0aDox1w', '6qoaIMP7vYA6fgQKCRsGEd', '2DInMe0DGTtKvMKciTGTKT', '1TUaqdDeYZhKhsYVmekfX7',
    '6f8Qk4f869gsmMeZqzLHXK', '5SKDiiflVhiCeVVqt4iju8', '1iTBcdsABWHvV0Frm6bVc5', '52rM6t6MUzA5lzPy0ljwtY', '3P4GOgfRk7oaNI1nSXu5uS',
    '3Kz5Nx1tF7A86xw5k6zEia', '5P4Vn3jxMnyzsyeKxLpa69', '597LRIZRwEuDeLXpswX62s', '6ZcJ0jyy8KxfL13m3u44lg', '6DSdRBXZNgHNNpj721mHZ0'];
  function playstationRows() {
    function row(id, name, load) {
      return within(load, 3000, name).then(function (items) { return items.length ? [{ id: id, name: name, items: items }] : []; })
        .catch(function (e) { log(name + ':', e.message); return []; });
    }
    return firstPrefs().then(function () {
      if (!pref('playstation')) return [];
      return Promise.all([
        row(FEATURED_ID, S.featuredTitle || 'Featured on PlayStation', gql(Q_SONGS, { uris: FEATURED.map(function (x) { return 'spotify:playlist:' + x; }) }).then(function (d) {
          return (path(d, 'lookupEntities') || []).map(function (e) { return fromEntity(e); }).filter(function (i) { return i && isPlaylist(i); });
        })),
        row(GAMING_ID, S.gamingTitle || 'Gaming music', gql(Q_PAGE, { uri: GAMING_PAGE, pagePagination: { offset: 0, limit: 1 }, sectionPagination: { offset: 0, limit: 20 } }).then(function (d) {
          return (path(d, 'browse.sections.items.0.sectionItems.items') || []).map(function (x) { return fromEntity(path(x, 'contentV2.data'), x.content); }).filter(Boolean);
        }))
      ]).then(function (r) { return r[0].concat(r[1]); });
    });
  }

  /* Spotify's home has no track count for albums and shows, and Sony's card then shows "0 songs".
     Asks for the missing ones, a few at a time. Late answers still reach the cached shelves. */
  var counts = {}, COUNT_WAIT = 3000, COUNT_AT_ONCE = 8;

  function addCounts(shelves) {
    var missing = {}, uris, started = Date.now();
    shelves.forEach(function (s) { s.items.forEach(function (i) {
      if (i.total != null || (i.type !== 'album' && i.type !== 'show' && i.type !== 'playlist')) return;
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
          duration: (path(x, 'duration.totalMilliseconds') || 0) / 1000, heard: (path(x, 'playedState.playPositionMilliseconds') || 0) / 1000, done: path(x, 'playedState.state') === 'COMPLETED', released: path(x, 'releaseDate.isoString'),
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
    /* Under an episode Sony writes the date and the length and draws how far it was heard. Without a position it draws
       half a bar. All of it is in milliseconds. */
    if (item.type === 'episode') {
      if (item.duration) out.metadata.runLength = Math.round(item.duration * 1000);
      out.metadata.resumePosition = Math.round((item.heard || 0) * 1000);
      if (item.done) out.metadata.isFullyPlayed = true;
      if (item.released) out.metadata.releaseDate = item.released;
    }
    if (item.description) out.metadata.descriptionShort = item.description;
    return out;
  }

  function homeCard(shelves) {
    return { partnerName: 'spotify', strands: shelves.map(function (s) {
      return { id: s.id, name: s.name, partnerName: 'spotify', cards: s.items.map(function (i) { return card(i); }) };
    }) };
  }

  /* What searches found. A result can still be playing when its search is gone, and needs its name then. */
  var kept = {}, keptCount = 0;
  function keep(i) {
    if (keptCount > 500) { kept = {}; keptCount = 0; }
    if (!kept[i.uri]) keptCount++;
    kept[i.uri] = i;
  }

  function findItem(uri) {
    var hit = null;
    ((homeCache && homeCache.shelves) || []).concat(lastFound() || []).some(function (s) { return s.items.some(function (i) { if (i.uri === uri) hit = i; return !!hit; }); });
    return hit || kept[uri] || null;
  }

  var trackOrder = {}; /* context uri: its track uris by position, as far as the card has loaded them */
  var songs = {}, songCount = 0; /* track uri: what its playlist said about it */

  function remember(i) {
    if (songCount > 3000) { songs = {}; songCount = 0; }
    if (!songs[i.uri]) songCount++;
    songs[i.uri] = i;
  }

  /* Playlists, albums and the liked songs start with a row that plays them shuffled. The card starts a song
     by its row number, which that extra row shifts, so every row of such a list carries its real
     position in its context address. wrapPlay takes the mark off again. */
  var MARK = '#spcard=', listTotals = {}, playHook = false;

  /* An artist's list has the ten popular songs only, but playing it goes on with all the albums. */
  function hasShuffleRow(uri, total) { var type = uriType(uri); return playHook && total > 1 && (type === 'playlist' || type === 'liked' || type === 'artist' || type === 'album'); }

  function shuffleRow(item, uri) {
    var row = card({ uri: uri, name: uriType(uri) === 'album' ? S.shuffleAlbumTitle || 'Shuffle album' : S.shuffleTitle || 'Shuffle play', type: 'track', image: item.image, artists: [S.shuffleText || 'Start with a random song'] }, uri + MARK + 'shuffle');
    row.id = 'spcard-shuffle';
    return row;
  }

  /* ---- The next songs, below the player ----
     Sony's player screen lists the playlist in its own order. Spotify's server knows what really
     comes next, queued songs and shuffled order included: up to 20 songs. */
  var NEXT = 'next:', refreshTimer = null;

  function knownSong(uri) { var x = songs[uri]; return x && x.name && (x.image || x.asked) ? x : null; }

  /* The addresses of the next songs in the player's own state, up to the hidden mark where the list starts over. */
  function nextUris(p) {
    var out = [];
    (p.next_tracks || []).some(function (t) {
      if (t.uri === 'spotify:delimiter' && path(t, 'metadata.hidden') === 'true') return true;
      if (path(t, 'metadata.hidden') !== 'true' && /^spotify:(track|episode):/.test(t.uri)) out.push(t.uri);
      return false;
    });
    return out;
  }

  /* After a change of shuffle the Web API still gives the old order for a while. Until `fresh` the next songs come
     from the player's state alone. `ready`: a state that was just read and has the new order. */
  var fresh = 0, ready = null;
  function stateSongs() {
    var tries = 0;
    function go() {
      var p = ready;
      ready = null;
      return Promise.all([player(), p || playerState()]).then(function (r) {
        var song = r[0] && r[0].srcUri, uris = nextUris(r[1]);
        if (song && r[1].track.uri !== song && ++tries < 6) return pause(0.3 * S.second).then(go);
        var missing = uris.filter(function (x, n) { return !knownSong(x) && uris.indexOf(x) === n; });
        return (missing.length ? askOnce(missing.slice(0, SONGS_AT_ONCE)): Promise.resolve()).then(function () {
          var items = uris.map(function (x) { return songs[x] || findItem(x); }).filter(Boolean);
          items.ended = !uris.length && !!(r[1].next_tracks || []).length;
          items.partial = missing.length > SONGS_AT_ONCE;
          return items;
        });
      });
    }
    return go();
  }

  function nextSongs(sure) {
    if (Date.now() < fresh) return stateSongs().catch(function (e) { log('songs from the player:', e.message); fresh = 0; return nextSongs(sure); });
    var tries = 0;
    function go() {
      return Promise.all([player(), web('/me/player/queue'), playerState().catch(function () { return null; })]).then(function (r) {
        var song = r[0] && r[0].srcUri, now = path(r[1], 'currently_playing.uri'), end = -1;
        var items = ((r[1] && r[1].queue) || []).map(function (t) { return fromWebTrack(t, t); }).filter(Boolean);
        /* Right after a song change the server can still be at the song before. */
        if (song && now !== song && ++tries < 6) return pause(400).then(go);
        if (song && now !== song && sure) return [];
        if (song && now !== song && items[0] && items[0].uri === song) items.shift();
        /* After the last song Spotify's list goes on with the next round, which its own apps do not show. A hidden mark is
           in between; the Web API leaves it out. */
        if (r[2] && r[2].track.uri === now) (r[2].next_tracks || []).some(function (t, n) { if (t.uri === 'spotify:delimiter' && path(t, 'metadata.hidden') === 'true') end = n; return end >= 0; });
        if (end >= 0 && end < items.length) { items = items.slice(0, end); items.ended = !end; return items; }
        var all = withoutLoop(items, path(r[1], 'currently_playing'));
        return all.length < items.length ? all : withLater(all, r[2] && r[2].track.uri === now ? r[2].next_tracks || [] : null, end, sure);
      });
    }
    return go();
  }

  var WEB_LIMIT = 20;
  /* Two refreshes at the same time share one request. */
  var lookups = {};
  function askOnce(uris) {
    var key = uris.join();
    function done() { delete lookups[key]; }
    if (!lookups[key]) { lookups[key] = askSongs(uris); lookups[key].then(done, done); }
    return lookups[key];
  }

  /* The Web API stops after 20 songs, the player's own list goes on, to about 80. It has addresses only, so the
     songs are looked up. Unless `sure`, that is not waited for. `partial`: there is more, or it is not known. */
  function withLater(items, next, end, sure) {
    function part() { items.partial = true; return items; }
    if (!items.length) return items;
    if (!next) return part();
    var uris = (end >= 0 ? next.slice(0, end) : next).filter(function (t) { return path(t, 'metadata.hidden') !== 'true' && /^spotify:(track|episode):/.test(t.uri); }).map(function (t) { return t.uri; });
    var fits = items.filter(function (x, n) { return x.uri === uris[n]; }).length;
    /* Right after a list was started the server can know only as many as the Web API, or still another order. */
    if (uris.length <= items.length && items.length < WEB_LIMIT) return items;
    if (uris.length <= items.length || fits * 2 < items.length) { log('later songs: the server has', uris.length, 'of which', fits, 'fit'); return part(); }
    uris = uris.slice(items.length);
    var missing = uris.filter(function (x, n) { return !knownSong(x) && uris.indexOf(x) === n; }), asks = [];
    if (missing.length && !sure) return part();
    for (var n = 0; n < missing.length; n += SONGS_AT_ONCE) asks.push(askOnce(missing.slice(n, n + SONGS_AT_ONCE)));
    return Promise.all(asks).then(function () {
      return items.concat(uris.map(function (x) { return songs[x] || findItem(x); }).filter(Boolean));
    }).catch(function (e) { log('later songs:', e.message); return part(); });
  }

  /* When nothing else follows, as after an album with one song, Spotify fills the list up with the same song
     again and again. `ended`: nothing but such repeats was there. */
  function withoutLoop(items, now) {
    function same(a, b) { return !!a && !!b && (a.uri === b.uri || (!!a.name && a.name === b.name && a.artists[0] === b.artists[0])); }
    var last = items[items.length - 1], at = items.length;
    while (at > 0 && same(items[at - 1], last)) at--;
    if (items.length - at < 2) return items;
    var out = items.slice(0, same(last, fromWebTrack(now, now)) ? at : at + 1);
    out.ended = !out.length;
    return out;
  }

  /* Queued songs that have not played yet, oldest first: the ones queued from this card, and after a single
     all that Spotify's server knows of, so also those queued on a phone or a PC. */
  var queued = [], queuedAt = 0;

  /* What the player on this PS5 last told Spotify's server. Unlike the Web API it says which songs were queued. */
  var STATE = 'https://spclient.wg.spotify.com/connect-state/v1/cluster';
  function playerState() {
    return authed(function (t) { return spotify(STATE, t); }).then(function (r) {
      var p = path(r, 'player_state');
      if (!p || !p.track) throw new Error('no player state');
      noteState(p);
      return p;
    });
  }

  function queuedSongs() {
    var tries = 0;
    function go() {
      return Promise.all([player(), playerState(), web('/me/player/queue').catch(function () { return null; })]).then(function (r) {
        var i = r[0], known = {};
        var list = (r[1].next_tracks || []).filter(function (t) { return t.provider === 'queue'; }).map(function (t) { return t.uri; });
        /* Right after a song change the server can still be at the song before. */
        if (i && i.srcUri && r[1].track.uri !== i.srcUri && ++tries < 4) return pause(400).then(go);
        ((r[2] && r[2].queue) || []).forEach(function (t) { var x = fromWebTrack(t, t); if (x) known[x.uri] = x; });
        function find(uri) { return known[uri] || songs[uri] || findItem(uri); }
        var missing = list.filter(function (uri) { return !find(uri); }).slice(0, SONGS_AT_ONCE);
        return (missing.length ? askSongs(missing).catch(function (e) { log('queued songs:', e.message); }) : Promise.resolve()).then(function () {
          var items = list.map(find).filter(Boolean);
          if (i && items[0] && playsNow(items[0], i)) items.shift();
          /* The server needs a moment to learn about a song queued here. Another edition can have another title too, so
             each song that only the server knows stands for one of ours. */
          if (Date.now() - queuedAt < 3000) items = items.concat(notIn(items, queued).slice(notIn(queued, items).length));
          queued = items;
          return items.slice();
        });
      });
    }
    return go().catch(function (e) { log('queue from Spotify:', e.message); return queued.slice(); });
  }

  /* Spotify often plays another edition of the queued song, with an address of its own: "Alejami gwiazd" was
     queued as 6G7Y... and played as 01bG... The title and the artist stay the same. */
  function playsNow(song, data) {
    return song.uri === data.srcUri || (!!song.name && song.name === data.mediaName && String(data.artistName || '').indexOf((song.artists || [])[0] || '') >= 0);
  }

  /* The songs of `list` that `items` does not have. For Spotify's list to have one, another edition is enough:
     compared by address alone, a song just queued was listed twice, and the second one could not be removed. */
  function notIn(items, list) {
    var rest = items.slice();
    function take(same) { for (var n = 0; n < rest.length; n++) if (same(rest[n])) { rest.splice(n, 1); return true; } return false; }
    return list.filter(function (x) { return !take(function (y) { return y.uri === x.uri; }); }).filter(function (x) {
      return !take(function (y) { return !!x.name && y.name === x.name && (y.artists || [])[0] === (x.artists || [])[0]; });
    });
  }

  /* After a single song only the queue is certain, so its list is made of the queued songs. */
  function isSingle(i) { return !i.contextUri || uriType(i.contextUri) === 'track'; }

  function nextDetail(uri, sure, single) {
    var list = single ? queuedSongs() : nextSongs(sure);
    return list.then(function (items) {
      if (!items.length) return items.ended ? { ended: true } : null;
      items.forEach(remember);
      var out = card(findItem(uri) || { uri: uri, name: '', type: uriType(uri) || 'playlist', artists: [] });
      out.name = S.nextTitle || 'Next up';
      out.cardType = 'playlist'; /* Sony draws the rows of an album without covers, and these songs come from anywhere. */
      out.partnerName = 'spotify';
      out.partial = !!items.partial;
      out.total = out.songCount = items.length;
      out.strands = [{ id: 'tracks', name: out.name, partnerName: 'spotify', total: items.length, cards: items.map(function (i, n) { return card(i, uri + MARK + NEXT + n + ':' + i.uri); }) }];
      return out;
    });
  }

  function sameStart(a, b) { return a.every(function (x, n) { return b[n] && b[n].uri === x.uri; }); }

  /* The menu shows the playlist beside the shelves, and Sony gives the player that same list. The next
     songs are therefore kept apart and only handed to the player screen: swapping the shared list
     made the menu's rows slide and scroll.
     `view`: the open player screen. `leaving`: one that is fading out. `own`: its list, {uri, rows}. The list is at most SHOWN songs long;
     `coming` has all that are known. */
  var SHOWN = 100, coming = [], own = null, view = null, leaving = null, waiting = false, draws = 0, loads = 0, drawing = false;

  function forSpotify(v) { var g = v.props && v.props.global, t = g && g.serviceType; return t === undefined || t === SPOTIFY_SERVICE; }
  function mine(v) { return !!own && forSpotify(v); }

  /* The last song is playing and nothing follows. The player then has no list, instead of the whole playlist. */
  var atEnd = false;

  function redraw() { try { if (view) view.forceUpdate(); } catch (e) { log('player screen:', e.message); } }

  function showList(uri, tracks, single) {
    if (own && view && (!waiting || blank) && own.uri === uri && own.single === single && own.given.length) return swapRows(tracks);
    setList(uri, tracks, single);
    redraw();
  }

  /* Sony's list fades in every row it gets anew, which made all of it flash with each song. So it keeps the rows it
     has, and they draw other songs, as while moving. It only hears about rows more or less at the end. */
  function swapRows(tracks) {
    var rest = own.rows.slice(), before = own.rows.map(function (x) { return x.context; }), had = own.given.length;
    var fresh = makeRows(own.uri, tracks, 0);
    own.rows = fresh.map(function (x) { for (var n = 0; n < rest.length; n++) if (rest[n].uri === x.uri) return rest.splice(n, 1)[0]; return x; });
    own.given = own.given.slice(0, fresh.length).concat(fresh.slice(had));
    coming = tracks;
    if (blank) { waiting = blank = false; before = []; }
    drawParts(before, true);
    if (fresh.length !== had) { grown++; redraw(); }
  }

  var made = 0; /* No two rows may have the same number and song. */
  function makeRows(uri, tracks, from) {
    made++;
    return tracks.slice(from, SHOWN).map(function (x, n) { return Object.assign({}, x, { context: uri + MARK + NEXT + made + '-' + (from + n) + ':' + x.uri }); });
  }
  /* More songs at the end: the rows that are there stay the same ones, so nothing is drawn anew. */
  var grown = 0; /* Sony's list only takes more or fewer rows when its refresh number changes, see hookPlayer. */
  function addRows(tracks) {
    var more = makeRows(own.uri, tracks, own.rows.length), given = own.given;
    coming = tracks;
    if (!more.length) return;
    own.rows = own.rows.concat(more);
    own.given = given.concat(more);
    grown++;
    redraw();
  }

  function setList(uri, tracks, single) {
    /* A list whose rows are the ones from below, unchanged, is taken for "first row deleted". Sony
       animates that, with the wrong song at the top meanwhile. A new number in every row avoids it. */
    draws++;
    coming = tracks;
    own = { uri: uri, single: single, rows: makeRows(uri, tracks, 0) };
    atEnd = false;
    own.given = own.rows; /* What Sony's list was given. Its rows can show another order, see placeRows. */
    if (S.trace) log('list set:', own.rows.slice(0, 3).map(function (x) { return x.name; }).join(' | '), own.rows.length);
    waiting = blank = false;
  }

  /* Resolves to {uri, tracks}; tracks is null if Spotify has nothing to show. */
  function loadNext(sure) {
    return player().then(function (i) {
      var uri = i && (i.contextUri || i.srcUri);
      if (!uri) return null;
      if (playing !== i.srcUri) { playing = i.srcUri; if (view) askLyrics(); }
      var single = isSingle(i);
      var ended = false, partial = false;
      return nextDetail(uri, sure, single).then(function (d) {
        ended = !!d && !!d.ended;
        partial = !!d && !!d.partial;
        var toModel = d && !d.ended && findExport('getStrandCardsModel');
        return toModel ? toModel(d, 'playlist', '') : null;
      }).then(function (m) { return { uri: uri, single: single, ended: ended, partial: partial, tracks: m && Array.isArray(m.tracks) && m.tracks.length ? m.tracks : null }; });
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
  var partTries = 0; /* How often a list that is not all there was asked for again. */
  function refreshNext(wait, moved) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      if (!view || waiting || moving || keeping) return;
      var n = ++loads;
      loadNext(true).then(function (a) {
        if (!view || waiting || moving || keeping || n !== loads || !a) return;
        if (!a.tracks) {
          /* The last queued song after a single is playing. Its list goes away, so the focus leaves it first. */
          if ((a.single || a.ended) && own) toTop();
          if (own ? a.single || a.ended || own.uri !== a.uri : atEnd !== a.ended) { own = null; atEnd = a.ended; redraw(); }
          return;
        }
        if (a.partial) {
          if (partTries++ < 10) setTimeout(function () { if (n === loads && !refreshTimer) refreshNext(0); }, 1000);
          if (own && own.uri === a.uri && a.tracks.length <= own.rows.length && sameStart(a.tracks, own.rows)) return;
        }
        var same = !!own && own.uri === a.uri && sameStart(own.rows, a.tracks);
        if (!same && moved) return refreshNext(1200, false);
        if (same) return addRows(a.tracks);
        showList(a.uri, a.tracks, a.single);
      }).catch(function (e) { log('next songs:', e.message); });
    }, wait);
  }

  /* A change made on a phone or a PC causes no event here. While the player is open, Spotify is asked
     now and then whether its queue is still the same. */
  var watchTimer = null, revision = null;
  function watchQueue(v) {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(function () {
      if (view !== v) return;
      playerState().then(function (p) {
        if (view !== v || waiting || moving || keeping || refreshTimer || p.queue_revision + ':' + (p.next_tracks || []).length === revision) return;
        revision = p.queue_revision + ':' + (p.next_tracks || []).length;
        refreshNext(0);
      }).catch(function () {}).then(function () { if (view === v) watchQueue(v); });
    }, 5 * S.second);
  }

  /* The server needs a moment to learn about a change made here, so it is asked twice. */
  function refreshTwice() { refreshNext(100); setTimeout(function () { refreshNext(0); }, 1500); }

  /* Nothing is drawn below the player until its list is there, instead of the playlist's rows.
     `blank`: the list stays, and only its rows are invisible meanwhile. The new songs are then drawn into them at once;
     a list that is made anew takes Sony's menu about a second to draw and to fade in. */
  var blank = false;
  function hidden(list) { return waiting && !blank && list.props.testID === 'player-tracklist'; }

  /* Asks for the list of a player that is opening. After a press in a playlist this has to wait for
     the song to change. Without an answer the player shows Sony's list. */
  var openTimer = null;
  function loadSoon(wait) {
    waiting = true;
    blank = false;
    clearTimeout(openTimer);
    openTimer = setTimeout(function () { openTimer = null; loadNow(); }, wait);
  }
  function loadNow() {
    var n = ++loads;
    waiting = true;
    partTries = 0;
    thisDevice().catch(function () {});
    return loadNext(false).catch(function (e) { log('next songs:', e.message); return null; }).then(function (a) {
      if (n !== loads) return;
      if (a && a.tracks) { showList(a.uri, a.tracks, a.single); if (a.partial) refreshNext(0); return; }
      waiting = blank = false; own = null; atEnd = !!a && a.ended; redraw();
    });
  }

  /* Shuffle was changed in the player's menu. The old list goes away at once, and the new one is drawn as soon as
     the player has told Spotify. When both orders are the same there is nothing to see, so that only takes time. */
  function newOrder(shuffle, on) {
    note('PRESS shuffle', shuffle, 'smart', on);
    if (!view || moving || !(own || atEnd)) return;
    var n = ++loads, old = order, began = Date.now(), again = false;
    clearTimeout(refreshTimer);
    refreshTimer = null;
    waiting = true;
    partTries = 0;
    fresh = began + 8 * S.second;
    if (own && own.given.length) { blank = true; drawParts([]); } else { draws++; redraw(); }
    function look() {
      return playerState().then(function (p) {
        var now = nextUris(p), start = now.slice(0, 5).join(), past = Date.now() - began;
        var right = !!path(p, 'options.shuffling_context') === shuffle && (path(p, 'options.modes.context_enhancement') === SMART) === on;
        /* Two choices soon after each other: the player's answer to the first one can undo the second. */
        if (!right && past > 1.2 * S.second && !again) {
          again = true;
          log('new order: asking for it again');
          command({ endpoint: 'set_options', shuffling_context: shuffle, modes: { context_enhancement: on ? SMART : 'NONE' } }).catch(function (e) { log('new order:', e.message); });
        }
        return right && ((start ? old.indexOf(start) < 0 : !!old) || past > 1.5 * S.second) ? p : null;
      }).catch(function () { return null; }).then(function (p) {
        if (n !== loads || p || Date.now() - began > 5 * S.second) return p;
        return pause(0.1 * S.second).then(function () { return n === loads ? look() : null; });
      });
    }
    look().then(function (p) {
      if (n !== loads) return;
      if (!p) { fresh = 0; log('new order: not seen'); return loadNow(); }
      ready = p;
      var seen = Date.now() - began;
      return loadNext(true).catch(function (e) { log('new order:', e.message); return null; }).then(function (a) {
        if (n !== loads) return;
        if (!a || (!a.tracks && !a.ended)) { fresh = 0; return loadNow(); }
        log('new order after', Date.now() - began, 'ms, the player had it after', seen);
        if (a.tracks) { showList(a.uri, a.tracks, a.single); if (a.partial) refreshNext(0); return; }
        waiting = blank = false; own = null; atEnd = true; redraw();
      });
    });
  }

  /* The list moves up at once when the song changes; the server's answer then only fills its end. */
  var shuffleWas = null, songStarts = 0;
  /* Started while it already is the current song, a song gives no "trackChanged". Sony's page waits for that and stays
     at 0:00, and so does the list below it. So the event is made up from what the player says about the song. Right after
     loading nobody knows yet which song is the current one (`playing` is empty), and that must not stop it. */
  var speaker = null;
  function missedStart(uri, calls, was) {
    keepTrying(function () {
      if (was !== songStarts || calls !== playCalls) return Promise.resolve('fine');
      return player().then(function (i) { return i && i.contextUri === uri && !!i.srcUri && (!playing || i.srcUri === playing) && i.isPlaying && speaker ? i : null; });
    }, 6, 2).then(function (i) {
      if (!i || i === 'fine' || was !== songStarts || calls !== playCalls) return;
      log('the same song again: told Sony\'s page');
      if (menu && typeof menu.setScreenState === 'function') menu.setScreenState({ srcUri: '' }); /* Else it takes the event for a duplicate. */
      speaker.emit('trackChanged', i);
      speaker.emit('durationChanged', i);
      speaker.emit('play', i);
    }).catch(function (e) { log('the same song again:', e.message); });
  }

  function onPlayerEvent(name, data) {
    if (!data || data.serviceType !== SPOTIFY_SERVICE) return;
    if (name === 'shuffle') {
      if (shuffleWas !== null && shuffleWas !== data.shuffleMode) {
        fresh = Date.now() + 8 * S.second;
        refreshTwice();
        setTimeout(function () { refreshNext(0); }, 0.5 * S.second);
      }
      shuffleWas = data.shuffleMode;
    }
    partTries = 0;
    if (data.durationMs > 0) songLength = data.durationMs;
    if (name === 'pause' || name === 'play') soundOn(name === 'play');
    if (name === 'progress' && data.progressMs !== undefined) heardTime(data.progressMs, clock.runs);
    if (name !== 'trackChanged') return;
    var before = playing, isQueued = queued.some(function (x) { return x.uri === data.srcUri; }) || queuedUris(lastState).indexOf(data.srcUri) >= 0;
    playing = data.srcUri;
    songStarts++;
    learnSongs([playing || '']);
    if (endsHere(playing, before, isQueued)) stopAtEnd(data);
    startedAt = Date.now();
    setClock(0, data.isPlaying === undefined || !!data.isPlaying);
    timeSure = timeResumed = false;
    timeWhole = true;
    skippedAt = polledAt = 0;
    dropBurst();
    if (view) askLyrics();
    moved(playing);
    note('PLAYS', data.mediaName || playing);
    if (Date.now() - drawnAt < 10 * S.second) setTimeout(askSmall, 0.7 * S.second);
    showSmart();
    if (moving) endMoving(false); /* The rows are about to move up. */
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
    /* After the last one of the list there is nothing to show meanwhile. */
    var left = at >= 0 && at + 1 < coming.length;
    refreshNext(left ? 400 : 100, left);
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
      try { hookStored(Page && Page.prototype); } catch (e) { log('stored rows:', e.message); }
      try { hookSearch(Page && Page.prototype); } catch (e) { log('search:', e.message); }
      return real.apply(this, arguments);
    };
    x.withGlobalContext.__spcard = true;
  }

  function watchView(v) {
    var st = v.state, list = st && st.getTracklistModel, target = st && st.getTargetContext, more = v.loadNextPage;
    if (v.__spcard || typeof list !== 'function' || typeof target !== 'function') return;
    v.__spcard = true;
    st.getTracklistModel = function () { var m = list.apply(this, arguments); return mine(v) ? Object.assign({}, m, { tracklistModel: own.rows }) : m; };
    st.getTargetContext = function () { var c = target.apply(this, arguments); return mine(v) ? Object.assign({}, c, { contextName: moving ? (S.movingTitle || 'Move') + ' "' + moving.name + '"' : S.nextTitle || 'Next up', contextTotal: own.rows.length, contextType: 'playlist', contextSubType: '' }) : c; };
    /* Sony draws no list for a single song. Only answered differently while drawing: going back asks the same. */
    var has = v.hasTrackContentByServiceType;
    v.hasTrackContentByServiceType = function () { return drawing && !own && atEnd && forSpotify(v) ? false : has.apply(this, arguments) || (drawing && mine(v) && own.single); };
    /* At its end Sony would load more of the playlist, into the shared list. */
    v.loadNextPage = function () { return mine(v) ? Promise.resolve() : more.apply(this, arguments); };
    var header = v.trackListRenderSectionHeader;
    if (typeof header === 'function') v.trackListRenderSectionHeader = function () { var me = this, args = arguments; return part(function () { return header.apply(me, args); }); };
    /* It keeps its list while it fades out, but the next press already belongs to a new player. */
    var back = v.onHandleBack;
    if (typeof back === 'function') v.onHandleBack = function () {
      if (view === v && backInLyrics()) return true;
      if (moving && view === v) { endMoving(false); return true; }
      if (view === v && path(arguments[0], 'keyEventType') !== 'Repeat') { backAt = Date.now(); freePane(true); }
      var r = back.apply(this, arguments);
      if (r !== false && view === v) { stop(); view = null; leaving = v; }
      return r;
    };
  }

  function stop() { moving = null; loads++; waiting = blank = false; clearTimeout(openTimer); openTimer = null; clearTimeout(refreshTimer); refreshTimer = null; clearTimeout(watchTimer); }

  /* The player screen. */
  function hookPlayer(proto) {
    var shown = proto && proto.componentDidMount, gone = proto && proto.componentWillUnmount, draw = proto && proto.render;
    if (typeof shown !== 'function' || typeof proto.focusPlayer !== 'function' || typeof draw !== 'function' || shown.__spcard) return;
    proto.render = function () {
      var g = this.props && this.props.global;
      try {
        watchView(this);
        /* Its list only looks at its songs again when this number changes. */
        this.state.refreshTracklist = ((g && g.refreshTracklist) || 0) * 10000 + (mine(this) ? draws + grown : 0);
        lyricsTime(this);
      } catch (e) { log('player screen:', e.message); }
      drawing = true;
      try { return draw.apply(this, arguments); } finally { drawing = false; }
    };
    proto.componentDidMount = function () {
      var g = this.props && this.props.global, t = g && g.serviceType !== undefined ? g.serviceType : this.state && this.state.serviceType;
      view = this;
      micFocus = spotFocus = false; /* Those of the player before. */
      if (leaving && !waiting) own = null;
      leaving = null;
      if (t === SPOTIFY_SERVICE && !own && !waiting) { loadNow(); redraw(); }
      if (t === SPOTIFY_SERVICE) { revision = null; watchQueue(this); if (!playing && g && g.srcUri) playing = g.srcUri; if (pref('lyrics')) lyricsOpen = true; askLyrics(); }
      return shown.apply(this, arguments);
    };
    proto.componentDidMount.__spcard = true;
    proto.componentWillUnmount = function () {
      if (view === this) { stop(); view = own = null; freePane(); }
      if (leaving === this) { leaving = null; if (!view && !openTimer && !waiting) own = null; }
      if (gone) return gone.apply(this, arguments);
    };
    S._test.player = proto;
    S._test.given = function () { return own ? own.given : []; };
    S._test.stepKey = stepKey;
    log('player screen found');
  }

  function toTop() { try { if (view) view.focusPlayer(); } catch (e) { log('player screen:', e.message); } }

  /* Opening the player from the mini player loads its list into the menu first, where it was to be seen until the player
     came up, and again after it was closed. The right side stays as it was drawn last, and what the menu had open before
     is put back when the player closes. */
  var pane = { page: null, drawn: null, before: null, kept: null, n: 0 }, OPEN_LIST = ['tracklistModel', 'tracklistSrcInfo', 'tracklistPage', 'tracklistTrackCount', 'targetContext'];
  function holdPane(page, uri) {
    var n = ++pane.n, st = page.state;
    /* The list that plays is open already: there is nothing to hide and nothing to put back. */
    pane.kept = null;
    if (!pane.before && st.tracklistModel && uri && path(st, 'targetContext.contextUri') === uri) return function () {};
    if (pane.page === page && pane.drawn && !pane.before) {
      pane.before = {};
      OPEN_LIST.forEach(function (k) { pane.before[k] = page.state[k]; });
    }
    return function () { setTimeout(function () { if (n === pane.n && !view) freePane(); }, 3 * S.second); }; /* The player did not come. */
  }
  /* Sony's Back gives the focus to the list if there is one, else to the tiles, so this has to run before it. Inside a
     key press the state only changes afterwards, so the focus is set once more for the tiles when it has.
     A list that comes back stays as it was drawn for another second: drawing it makes its rows anew, and without rows
     the focus lands around the whole list or on the mini player. */
  function freePane(back) {
    var page = pane.page, before = pane.before, kept;
    if (!before) return;
    pane.before = null;
    try {
      if (back && before.tracklistModel && page.state.tracklistModel) {
        kept = pane.kept = [before.tracklistModel, page.state.tracklistModel];
        setTimeout(function () { if (pane.kept === kept) { pane.kept = null; page.setState({}); } }, S.second);
        return page.setScreenState(before);
      }
      page.setScreenState(before);
      if (before.tracklistModel && typeof page.refreshLists === 'function') page.refreshLists();
      page.setState({}, function () { if (back && !view) page[before.tracklistModel ? 'focusTracklist' : 'focusPlaylists'](); });
    } catch (e) { log('menu:', e.message); }
  }
  /* For the log: whether the focus reached a row of the list after Back. */
  var backAt = 0;
  function watchRows(list) {
    if (!list.props || list.props.testID !== 'tracklist') return;
    ['onFocus', 'onFocusItemChanged'].forEach(function (name) {
      var real = list[name];
      if (typeof real !== 'function' || real.__spcard) return;
      list[name] = function (e) {
        if (Date.now() - backAt < 1500) log('after Back:', name, (e && e.itemIndex !== undefined ? 'row ' + e.itemIndex : ''), (Date.now() - backAt) + ' ms');
        return real.apply(this, arguments);
      };
      list[name].__spcard = true;
    });
  }

  /* The music page, which opens the player. */
  function hookPage(proto) {
    var build = proto && proto.buildTracklistForPlayer, show = proto && proto.showFullPlayerViaContext;
    if (typeof build !== 'function' || typeof show !== 'function' || build.__spcard) return;
    proto.buildTracklistForPlayer = function (what) {
      /* Opening the player from the mini player waits for this; only that call has a picture. */
      if (view || !what || what.serviceType !== SPOTIFY_SERVICE || !('image_url' in what)) return build.apply(this, arguments);
      var opened = holdPane(this, what.uri), both = Promise.all([build.apply(this, arguments), loadNow()]).then(function (v) { return v[0]; });
      both.then(opened, opened);
      return both;
    };
    proto.buildTracklistForPlayer.__spcard = true;
    proto.showFullPlayerViaContext = function (context, service) {
      if (service === SPOTIFY_SERVICE && !view) { own = null; loadSoon(3000); }
      /* When nothing played before, the player opens without a title until Spotify reports the song. */
      try {
        var song = service === SPOTIFY_SERVICE && context && (songs[context.uri] || (oneSong(context) && findItem(context.uri)));
        if (song && song.name && this.state && !this.state.mediaName) this.setScreenState({ explicit: !!song.explicit, mediaName: song.name, artistName: (song.artists || []).join(', ') });
      } catch (e) { log('title:', e.message); }
      if (!context || !context.pressedTile) return show.apply(this, arguments);
      /* Pressed as a tile: no list is open yet. The player needs one, without it its buttons get no focus. */
      var page = this, args = arguments;
      return within(Promise.resolve(this.buildTracklistForPlayer({ id: lastPart(context.uri), uri: context.uri, serviceType: service, serviceName: 'spotify' })), 2000, 'list').catch(function (e) { log('player list:', e.message); })
        .then(function () { return show.apply(page, args); });
    };
    /* Asked for what it started last, Sony's player only resumes, and the page takes that for an error
       ("Something went wrong"). Forgetting it first starts it over, as Sony does for Apple Music. */
    var play = proto.playContextByUri;
    if (typeof play === 'function' && typeof proto.getAudioPlayerByServiceType === 'function') proto.playContextByUri = function (uri, offset, service) {
      if (service !== SPOTIFY_SERVICE) return play.apply(this, arguments);
      var page = this, args = arguments;
      return Promise.resolve(this.getAudioPlayerByServiceType(service)).then(function (p) {
        if (p && p.uri === uri && typeof p.reset === 'function') { p.reset(); log('started over'); }
      }).catch(function (e) { log('start over:', e.message); }).then(function () { return play.apply(page, args); });
    };
    /* The player needs the list of a single song, but the menu behind it must not show it: it flashed up
       before the player opened. The tiles stay instead. */
    var name = proto.renderRightPane ? 'renderRightPane' : 'renderCenterPane', right = proto[name]; /* its name on 9.60 */
    if (typeof right === 'function' && typeof proto.renderPlaylists === 'function') proto[name] = function () {
      var st = this.state || {}, t = st.targetContext, list = st.tracklistModel;
      if ((pane.before || (pane.kept && list && pane.kept.indexOf(list) >= 0)) && pane.page === this && !st.errorState) return pane.drawn;
      pane.page = this;
      if (list && list.length <= 1 && !st.errorState && st.shelvesDataSource && t && t.contextServiceType === SPOTIFY_SERVICE &&
        oneSong({ serviceName: 'spotify', uri: t.contextUri })) return pane.drawn = this.renderPlaylists();
      return pane.drawn = right.apply(this, arguments);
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

  function command(what, own) {
    if (!own) keeping = null;
    if (what.endpoint === 'set_queue') noteLoop(what.next_tracks);
    note('SENT', what.endpoint, what.signal_id || path(what, 'track.uri') || '', what.next_tracks ? 'next ' + what.next_tracks.length + ': ' + what.next_tracks.slice(0, 6).map(titleOf).join(' / ') : '');
    var body = JSON.stringify({ command: what });
    function go() {
      return thisDevice().then(function (d) {
        return authed(function (t) { return spotify(JUMP + d + '/to/' + d, t, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body }); });
      });
    }
    return go().then(function (r) { if (what.endpoint === 'set_queue') queueAt = Date.now(); return r; }).catch(function (e) {
      device = null;
      if (what.endpoint === 'signal' && !e.status) throw e; /* It may have arrived. Sent twice it would hide the next song too. */
      return go();
    });
  }

  /* ---- Smart shuffle ----
     Spotify's third shuffle setting mixes in songs that are not in the playlist. The PS5's player knows it, Sony's
     card does not. Spotify remembers it for each playlist, so "Shuffle play" and other devices follow by themselves.
     `on`: it plays that way. `can`: Spotify allows it for this list. `until`: what was chosen here counts until then,
     because the server needs a moment. `picks`: the songs Spotify mixed in. `playing`: the song that plays now. */
  var SMART = 'RECOMMENDATION', GREEN = '#1ed760', smart = { on: false, can: false, until: 0 }, picks = {}, playing = '', popup = null, order = '';

  function noteState(p) {
    lastState = p;
    seeSongs(p);
    learnSongs([p.track].concat((p.next_tracks || []).slice(0, LEARN_NEXT), (p.prev_tracks || []).slice(-2)).map(function (t) { return (t && t.uri) || ''; }));
    var mode = path(p, 'options.modes.context_enhancement'), on = mode === SMART && path(p, 'options.shuffling_context') === true;
    var no = path(p, 'restrictions.disallow_setting_modes.context_enhancement.values.' + SMART + '.reasons') || [];
    var can = on || (!!path(p, 'options.modes') && !no.length), late = Date.now() < smart.until && on !== smart.on, was = smart.on + ' ' + smart.can;
    picks = {};
    [p.track].concat(p.next_tracks || []).forEach(function (t) { if (path(t, 'metadata.provider') === 'enhanced_recommendation') picks[t.uri] = true; });
    order = nextUris(p).join();
    ownList = uriType(p.context_uri) === 'playlist' && !!session && !!session.user && path(p, 'context_metadata.context_owner') === session.user ? p.context_uri : '';
    if (!late) { smart.on = on; smart.can = can; }
    if (was !== smart.on + ' ' + smart.can) log('smart shuffle:', smart.on ? 'on' : smart.can ? 'off' : 'not for this list', uriType(p.context_uri) || '', no.join());
    checkPlus();
    showSmart(was !== smart.on + ' ' + smart.can);
  }

  function smartNow() { return smart.on; }
  /* A song that was just added to the playlist loses its mark at once, Spotify's answer takes a moment. */
  function isPick(uri) { var x = plus[ownList + uri]; return !!picks[uri] && !(x && x.added); }
  function playsPick() { return isPick(playing); }
  function pickNow(p) { var row = rowNow(p); return !!row && isPick(row.uri); }
  /* Draws what has changed: the icon in the player, the marks in the list, and the open Options menu. */
  function showSmart(menu) {
    if (plusFocus && (plusFocus === 'minus' ? plusNow() !== 'add' : !plusNow())) { plusFocus = ''; toTop(); } /* The button goes away, so the focus leaves it first. */
    parts.slice().forEach(function (p) { try { if (p.props.live ? p.shown !== p.props.live() : p.props.height && p.pick !== pickNow(p)) p.forceUpdate(); } catch (e) { log('smart shuffle:', e.message); } });
    try { if (menu && popup) popup.forceUpdate(); } catch (e) { log('smart shuffle:', e.message); }
  }

  function setSmart(on, shuffle) {
    note('PRESS smart shuffle', on ? 'on' : 'off', shuffle);
    var was = smart.on;
    smart.on = on;
    smart.until = Date.now() + 4 * S.second;
    showSmart(true);
    newOrder(shuffle, on);
    return command({ endpoint: 'set_options', shuffling_context: shuffle, modes: { context_enhancement: on ? SMART : 'NONE' } }).then(function () {
      log('smart shuffle turned', on ? 'on' : 'off');
      refreshNext(1.5 * S.second);
      /* The player should have turned shuffle on along with it. */
      if (on) setTimeout(function () { if (smart.on) shuffleOn(nativeModules().VshNMMediaModule); }, 2.5 * S.second);
    }, function (e) {
      log('smart shuffle:', e.message);
      smart.on = was; smart.until = 0;
      showSmart(true);
      if (waiting && view) { fresh = 0; loadNow(); }
      tell('Could not change smart shuffle.');
    });
  }

  function element(type, props, inside) { return ReactLib.createElement(type, Object.assign({}, props, { children: inside })); }
  /* Finds an element by its testID and puts another one in its place. Everything around it is copied, not changed. */
  function change(x, id, make) {
    if (Array.isArray(x)) {
      var done = false, list = x.map(function (c) { var n = done ? c : change(c, id, make); if (n !== c) done = true; return n; });
      return done ? list : x;
    }
    if (!x || typeof x !== 'object' || !x.props) return x;
    if (id.test(x.props.testID || '')) return make(x);
    var inside = change(x.props.children, id, make);
    return inside === x.props.children ? x : withProps(x, { children: inside });
  }
  function withProps(x, more) { return Object.assign({}, x, { props: Object.assign({}, x.props, more) }); }

  /* The PS5 has no such icon. A star with four points is what is left of a dark square when each corner is
     covered by a circle that sits a little outside of it. */
  function star(size, left, top) {
    var round = 0.57 * size, near = -0.1 * size, far = 1.1 * size;
    var corners = [[near, near], [far, near], [near, far], [far, far]].map(function (c, n) {
      return ReactLib.createElement(NativeLib.View, { key: 'c' + n, style: { position: 'absolute', left: c[0] - round, top: c[1] - round, width: 2 * round, height: 2 * round, borderRadius: round, backgroundColor: GREEN } });
    });
    return element(NativeLib.View, { key: 'star' + size, style: { position: 'absolute', left: left, top: top, width: size, height: size, overflow: 'hidden', backgroundColor: '#121212' } }, corners);
  }
  /* Text with the mark in front, as in Spotify's own apps. `top`: for text that can have several lines, how far
     down the mark has to be to sit in the middle of the first one. */
  function withMark(text, top) {
    var mark = element(NativeLib.View, { key: 'mark', testID: 'spcard-smart-mark', style: { width: 24, height: 24, borderRadius: 4, marginRight: 8, marginTop: top || 0, overflow: 'hidden', backgroundColor: GREEN } }, [star(14, 2, 8), star(9, 13, 2)]);
    return element(NativeLib.View, { style: { flexDirection: 'row', alignItems: top ? 'flex-start' : 'center', maxWidth: '100%' } }, [mark, withProps(text, { style: [].concat(text.props.style, { flexShrink: 1 }) })]);
  }

  /* ---- "Add to this playlist", for a song that Spotify mixed into a playlist of the user ----
     `ownList`: the playlist that plays, if it is the user's own. `plus`: the songs the button was looked up or pressed
     for, so that an added one can still be removed when it plays again. The request is the one for the heart, limited to that playlist, as in Spotify's TV app. */
  var ownList = '', plus = {}, plusFocus = '';
  function plusNow() {
    var a = ownList && playing && plus[ownList + playing];
    if (a) return a.added ? 'added' : 'add';
    return ownList && picks[playing] ? 'add' : '';
  }
  /* The song can be in the playlist already, or not any more, changed on another device. Asked each time it starts. */
  function checkPlus() {
    if (!plusNow()) return;
    var a = plusSong(), presses = a.presses;
    if (a.asked === songStarts || a.busy) return;
    a.asked = songStarts;
    gql(Q_CURATED, { uris: [a.uri], contextUri: a.list }).then(function (d) {
      if (a.presses !== presses) return;
      a.added = !!path(d, 'lookupEntities.0.isCurated');
      showSmart();
    }).catch(function (e) { log('in the playlist:', e.message); });
  }
  function plusSong() { return plus[ownList + playing] || (plus[ownList + playing] = { uri: playing, list: ownList, added: false, presses: 0 }); }
  /* After a change of the playlist that plays, Spotify often mixes the next songs anew. So they are put back as they
     were before. The played songs stay as Spotify has them: those it does not expect there turn up among the next ones.
     `keeping`: the plan. `p`: the player's state before. `now`: the song that plays. `last`: the one before it.
     `next`: the songs that have to follow. `sure`: Spotify leaves the order alone, as when a song is added. `since`: when
     the change was made; about 0.5 s later Spotify has mixed the songs. A change of the queue made meanwhile ends this. */
  var keeping = null;
  function planFrom(p, last) { return { p: p, now: p.track.uri, last: last, next: p.next_tracks || [], sent: 0, sure: false, since: 0 }; }
  function followPlan(uri) {
    var k = keeping;
    if (!k || uri === k.now) return;
    if (k.next.length && k.next[0].uri === uri) k.next = k.next.slice(1);
    else if (uri === k.last) { keeping = null; return; } /* Gone back on another device. */
    /* Any other song: Spotify had mixed the queue already. All of ours still follow. */
    k.last = k.now;
    k.now = uri;
  }

  /* One at a time: a queue sent while the player is changing songs takes it back to the old song, and several of them
     made it hang. So changes and repairs wait here for each other. */
  var line = Promise.resolve(), inside = 0, songAt = 0, queueAt = 0, CALM = 0.7, GAP = 0.4;
  function inLine(f) {
    var r = line.then(f), out = function () { inside--; };
    inside++;
    line = r.then(out, out);
    return r;
  }
  /* The state once Spotify and the PS5 agree on the song. `was`: and another one has started since. */
  function settled(tries, was) {
    return playerState().then(function (p) {
      if (p.track.uri === playing && songStarts !== was) return p;
      if (tries > 1) return pause(0.1 * S.second).then(function () { return settled(tries - 1, was); });
      throw new Error('the player is not ready');
    });
  }
  /* How long to wait until the song has played long enough for a new queue. Also some time after the last queue: one sent
     60 ms after another was not used yet when the skip came, and the wrong song played. */
  function calmIn() { return Math.max(0, CALM * S.second - (Date.now() - songAt), GAP * S.second - (Date.now() - queueAt)); }

  /* For changes that the user asks for: `edit` gets the state and gives the next songs, or nothing when there is nothing
     to do. Waits its turn, and for the song that plays to be known on both sides. */
  function changeQueue(edit) {
    var waits = 20;
    function go() {
      var calm = calmIn();
      if (calm) return pause(calm).then(go);
      return playerState().then(function (p) {
        if (playing && p.track.uri !== playing && waits-- > 0) return pause(0.1 * S.second).then(go);
        if (calmIn()) return go(); /* The next song started meanwhile. */
        var next = edit(p);
        return next ? command({ endpoint: 'set_queue', next_tracks: next, prev_tracks: p.prev_tracks || [], queue_revision: p.queue_revision }).then(function () { return true; }) : false;
      });
    }
    return inLine(go);
  }

  function keepQueue(k) {
    var run = k.run = {}, waits = 20;
    k.sent = 0;
    k.since = Date.now();
    function live() { return keeping === k && k.run === run; }
    function look(tries) {
      return pause(0.4 * S.second).then(function () { return live() && inLine(function () {
        if (calmIn()) { if (waits-- > 0) tries++; return; }
        return playerState().then(function (p) {
          if (!live()) return;
          if (!sameList(k.p, p)) { tries = 0; return; }
          if (p.track.uri !== playing || playing !== k.now) { if (waits-- > 0) tries++; return; }
          /* Spotify keeps 80 songs. */
          var want = nextUris({ next_tracks: k.next }).slice(0, 80), now = nextUris(p).filter(function (x) { return x !== k.added || nextUris({ next_tracks: k.next }).indexOf(x) >= 0; }), ends = k.next.some(function (t) { return t.uri === 'spotify:delimiter'; });
          if (want.every(function (x, n) { return now[n] === x; }) && (!ends || now.length === want.length)) { if (Date.now() - k.since > 1.2 * S.second) k.sure = true; return; }
          k.sure = false;
          log('added song: the queue changed,', now.length, 'songs instead of', want.length);
          if (k.sent++ > 3) { tries = 0; return; }
          return command({ endpoint: 'set_queue', next_tracks: k.next.slice(0, 80), prev_tracks: p.prev_tracks || [], queue_revision: p.queue_revision }, true).then(function () { log('the queue is put back'); });
        });
      }); }).catch(function (e) { log('queue after adding:', e.message); }).then(function () {
        if (!live()) return;
        if (tries > 1) return look(tries - 1);
        keeping = null;
        fresh = Date.now() + 8 * S.second;
        if (view && !waiting && !moving) refreshNext(0);
      });
    }
    return look(8);
  }

  /* ---- Going back after "+" ----
     When the playlist changes, Spotify looks up the list anew. The mixed-in song that plays is then in no list, and it
     is missing from the played songs once the next one starts. Songs of our own among the played ones are not taken
     reliably. So from "+" on the played songs are kept here, and going back puts the right one first among the next
     songs and skips to it. Ends when something else is played or shuffle is changed.
     `back`: the played songs. `now`: the one that plays. `seen`: Spotify's entry for each song.
     `hidden`: not to be gone back to. */
  var trail = null, lastState = null, startedAt = 0, playCalls = 0;
  function sameList(p, q) {
    var set = function (x) { return JSON.stringify([x.context_uri, x.session_id, !!path(x, 'options.shuffling_context'), path(x, 'options.modes.context_enhancement')]); };
    return set(p) === set(q);
  }
  function startTrail(p) {
    if (trail && sameList(trail.p, p)) return;
    trail = { p: p, now: p.track.uri, back: (p.prev_tracks || []).map(function (t) { return t.uri; }), seen: {}, hidden: '' };
    seeSongs(p);
    if (playing && playing !== trail.now) follow(playing); /* Skipped meanwhile. */
  }
  function seeSongs(p) {
    if (trail) [p.track].concat(p.next_tracks || [], p.prev_tracks || []).forEach(function (t) { if (t && t.uri && !trail.seen[t.uri]) trail.seen[t.uri] = t; });
  }
  function follow(uri) {
    if (uri === trail.now) return;
    if (trail.now !== trail.hidden) trail.back.push(trail.now);
    trail.now = uri;
    trail.back = trail.back.slice(-50);
  }
  /* ---- L1 and R1 ----
     Sony's own commands are the quickest, so they are used whenever Spotify's list is right. Otherwise the right song is
     put first and skipped to, which takes about a second. What is pressed meanwhile is added up and done in one jump.
     `todo`: songs still to go, negative is back. `expect`: what is true once `uri` plays. `via`: songs passed on the way.
     `direct`: `songStarts` when R1 was last handed to Sony. */
  var todo = 0, working = false, expect = null, direct = -1;
  /* After a single song Spotify stops: a hidden mark in its queue says so. But whenever the queue is changed while such
     a song is what was started, the player puts that song in front of the mark, on a PC too (tried on 13.60 with the mark
     sent in five ways). It would play again after the last queued song. So it is paused when it comes up.
     `loop`: that song, once the queue was changed. `ended`: `songStarts` of the song that was paused for it. */
  var loop = null, ended = -1, wentBack = 0;
  function noteLoop(next) {
    var p = lastState, again = p && uriType(p.context_uri) === 'track' ? (next || []).filter(function (t) { return t.provider !== 'queue' && uriType(t.uri) === 'track'; })[0] : null;
    loop = again ? { song: again.uri, context: p.context_uri, calls: playCalls } : null;
  }
  function endsHere(uri, before, queuedToo) {
    return !!loop && uri === loop.song && !!before && before !== uri && !queuedToo && loop.calls === playCalls && Date.now() - wentBack > 3 * S.second &&
      !path(lastState, 'options.repeating_context') && !path(lastState, 'options.repeating_track');
  }
  function stopAtEnd(data) {
    var media = path(nativeModules(), 'VshNMMediaModule');
    ended = songStarts;
    log('the end of the queue: paused');
    try {
      Promise.resolve(media.PlayerCommand({ command: nativeNames().pauseCommand || 'pause', srcId: data.srcId, playbackSource: data.playbackSource })).catch(function (e) { log('pause:', e.message); });
    } catch (e) { log('pause:', e.message); }
  }
  /* Sony waits ten seconds for a song after R1 and then says that something went wrong, also when the player has
     rightly stopped at the end. */
  function calmSony() {
    var was = songStarts;
    pause(1.5 * S.second).then(player).then(function (i) {
      if (was === songStarts && i && !i.isPlaying && menu && typeof menu.actionHandler === 'function') menu.actionHandler({ action: 'cancel watchdog' });
    }).catch(function (e) { log('end of the list:', e.message); });
  }

  function moved(uri) {
    var e = expect;
    songAt = Date.now();
    if (e && uri !== e.uri && e.via.indexOf(uri) >= 0) return;
    expect = null;
    if (e && uri === e.uri) {
      if (trail && e.back) { trail.back = e.back.slice(-50); trail.now = uri; }
      if (keeping) { keeping.last = ''; keeping.now = uri; keeping.next = e.next; }
      return;
    }
    if (trail) follow(uri);
    followPlan(uri);
  }
  function landed(was, tries) {
    if (songStarts !== was) return Promise.resolve(true);
    if (tries < 1) return Promise.resolve(false);
    return pause(0.1 * S.second).then(function () { return landed(was, tries - 1); });
  }
  function work(real) {
    var calls = playCalls, names = nativeNames();
    function sony(n) { return real(n < 0 ? names.previousCommand : names.nextCommand); }
    function again() {
      if (!todo || calls !== playCalls) return;
      return settled(20, direct).then(function (p) {
        direct = -1;
        if (!todo || calls !== playCalls) return;
        if (trail && (!sameList(trail.p, p) || p.track.uri !== trail.now)) trail = null;
        if (keeping && (!sameList(keeping.p, p) || p.track.uri !== keeping.now)) keeping = null;
        var t = trail, k = keeping, was = songStarts, plain = !k || k.sure, next = k ? k.next : p.next_tracks || [], back = t ? t.back : [];
        var end = next.length, n = todo;
        next.some(function (x, i) { if (x.uri === 'spotify:delimiter') end = i; return end === i; });
        var last = back[back.length - 1], theirs = path((p.prev_tracks || []).slice(-1)[0], 'uri');
        n = n > 0 ? Math.min(n, end) : -Math.min(-n, back.length);
        if (!n || n === 1 && plain || n === -1 && plain && theirs === last && path(p, 'index.track') != null) {
          var way = todo < 0 ? -1 : 1;
          todo -= way;
          if (n < 0) expect = { uri: last, via: [], back: back.slice(0, -1), next: [p.track].concat(next) };
          return sony(way).then(function () { return landed(was, 15); }).then(function () { if (n) return again(); todo = 0; });
        }
        if (calmIn()) return pause(calmIn()).then(again); /* More presses can still be added up. */
        todo = 0;
        var here = p.track.uri === path(t, 'hidden') ? [] : [p.track.uri], uris = function (l) { return l.map(function (x) { return x.uri; }); };
        if (n > 0) {
          next = next.slice(n - 1);
          var passed = uris((k ? k.next : p.next_tracks).slice(0, n - 1));
          expect = { uri: next[0].uri, via: passed, back: t && back.concat(here, passed), next: next.slice(1) };
        } else {
          next = back.slice(n).map(function (u) { return t.seen[u] || { uri: u }; }).concat([p.track], next);
          expect = { uri: next[0].uri, via: [], back: back.slice(0, n), next: next.slice(1) };
        }
        var goal = next[0].uri;
        return command({ endpoint: 'set_queue', next_tracks: next.slice(0, 80), prev_tracks: p.prev_tracks || [], queue_revision: p.queue_revision }, true)
          .then(function () { return command({ endpoint: 'skip_next' }, true); })
          .then(function () { return landed(was, 15); }).then(function (yes) {
            if (yes) return;
            /* Seen when the player was still busy with the song before. */
            return playerState().then(function (q) {
              log('the skip got lost');
              if (q.track.uri === goal || path(q, 'next_tracks.0.uri') !== goal) return;
              return command({ endpoint: 'skip_next' }, true);
            }).then(function () { return landed(was, 15); }).then(function (yes) { if (!yes) throw new Error('the player does not answer'); });
          }).then(function () { log(n < 0 ? 'went back' : 'went on', Math.abs(n), playing === goal ? '' : 'but another song plays'); return again(); });
      });
    }
    working = true;
    return inLine(again).catch(function (e) {
      var way = todo;
      log('skipping:', e.message);
      expect = trail = keeping = null;
      if (way && calls === playCalls) return sony(way);
    }).catch(function (e) { log('skipping:', e.message); }).then(function () { working = false; direct = -1; todo = 0; });
  }
  function nativeNames() { return path(S.nativeModules(), 'VshNMMediaModule.PlayerCommands') || {}; }
  function wrapBack(media) {
    var real = media && media.PlayerCommand;
    if (typeof real !== 'function' || real.__spcard) return;
    function wrapped(a) {
      note('PRESS', a && a.command, 'after', Date.now() - startedAt, 'ms', working ? '(added up, ' + todo + ')' : '');
      var self = this, all = arguments, names = nativeNames(), what = a && a.command, back = !!what && what === names.previousCommand;
      if (!back && (!what || what !== names.nextCommand)) { if (what === names.toggleCommand || what === names.playCommand) ended = -1; return real.apply(self, all); }
      if (!back) {
        calmSony();
        if (ended === songStarts && !queued.length && !queuedUris(lastState).length) return Promise.resolve({ result: 0 }); /* Stopped at the end. */
      } else wentBack = Date.now();
      var late = Date.now() - startedAt > 3 * S.second;
      if (back) startedAt = Date.now();
      if (!working) {
        if (!trail && !keeping && !inside) return real.apply(self, all);
        if (back && late) return real.apply(self, all); /* Later in the song it starts over, as always. */
        if (!back && !inside && (!keeping || keeping.sure) && direct !== songStarts) { direct = songStarts; return real.apply(self, all); }
      }
      todo = Math.max(-10, Math.min(10, todo + (back ? -1 : 1)));
      if (!working) work(function (name) { return Promise.resolve(real.call(self, Object.assign({}, a, { command: name }))); });
      return Promise.resolve({ result: 0 });
    }
    wrapped.__spcard = true;
    try { media.PlayerCommand = wrapped; } catch (e) { log('going back:', e.message); }
  }

  function pressPlus() {
    if (!plusNow()) return;
    var a = plusSong(), add = !a.added;
    note('PRESS plus:', add ? 'add' : 'take out', titleOf(a.uri), a.busy ? '(still busy, ignored)' : '');
    if (a.busy) return;
    a.busy = true;
    a.presses++;
    var last = lastState && lastState.track.uri === a.uri ? lastState : null; /* In case the next song starts before we hear more. */
    a.added = add;
    showSmart();
    var k = null;
    /* Saving waits in the line as well: a queue sent at the same moment brings played songs among the next ones. */
    return inLine(function () { return settled(8).then(function (p) {
      if (p.track.uri !== a.uri) return;
      /* Pressed again before the queue was right: what it was first counts. */
      if (keeping && keeping.now === a.uri && sameList(keeping.p, p)) k = keeping;
      else k = keeping = planFrom(p, path((p.prev_tracks || []).slice(-1)[0], 'uri') || '');
      k.run = null;
      k.sure = add && (k.sure || !k.since);
      startTrail(p);
    }).catch(function () {}).then(function () {
      /* Nothing is sent to the player. With Spotify's signal "plus" the next songs were mixed anew, and once the
         song was taken out again, going back did not find it. */
      return gql(add ? M_SAVE : M_REMOVE, { uri: a.uri, constrainedMode: { contextUri: a.list } }, true).then(function (d) {
        if (!path(d, (add ? 'curateItems' : 'uncurateItems') + '.responses.0.context.data')) throw new Error('Spotify did not save the change');
      });
    }); }).then(function () {
      dropPages();
      countOn(a.list, add ? 1 : -1);
      log(add ? 'added to the playlist' : 'removed from the playlist');
      if (!k && last) startTrail(last);
      if (k && keeping === k) keepQueue(k);
    }).catch(function (e) {
      log('playlist:', e.message);
      if (keeping === k) keeping = null;
      a.added = !add;
      tell(add ? 'Could not add the song to the playlist.' : 'Could not remove the song from the playlist.');
    }).then(function () { a.busy = false; showSmart(); });
  }
  /* ---- "Add to <playlist>" in the Options menu, for any song, when a playlist of the user plays ----
     Part of the setting "Playlist control".
     The request is the one of the + button. Which playlist plays is asked once per song, when a menu is opened. */
  function listThatPlays() {
    /* Spotify's server still names the playlist of the last session when nothing plays here, so the player is asked first. */
    return within(player(), 500, 'player').catch(function (e) { log('playlist that plays:', e.message); return null; }).then(function (i) {
      if (!i || !i.srcUri) return '';
      var known = lastState && lastState.track.uri === i.srcUri;
      return (known ? Promise.resolve() : within(playerState(), 800, 'player state').catch(function (e) { log('playlist that plays:', e.message); })).then(function () { return ownList; });
    });
  }
  function listName(list) {
    var name = path(findItem(list), 'name') || '';
    return shortTitle(name);
  }
  /* No entry for songs that are in the playlist already: those of the open playlist, and in "Next up" those that come
     from the playlist. Spotify is not asked about these, because it can play another edition than the one in the
     playlist, and then says that the song is not in it. */
  function addsTo(list, row) {
    var from = String(row.context || ''), next = nextTrack(row);
    if (!list) return false;
    if (from.indexOf(MARK + NEXT) < 0) return from.split(MARK)[0] !== list;
    return !next || next.provider !== 'context' || !!picks[row.uri];
  }
  /* What Spotify knows about a row of "Next up". `provider`: 'queue' if it was queued, 'context' if it comes from
     the list that plays, 'autoplay' if Spotify goes on by itself. */
  function nextTrack(row) {
    var song = String(row.context).indexOf(MARK + NEXT) >= 0 ? nameRow(row) : null;
    return song ? (path(lastState, 'next_tracks') || []).filter(function (t) { return t.uri === row.uri; })[song.nth] || null : null;
  }
  /* Songs can only be queued while the PS5 has something to play, and not while DJ plays. */
  function canQueue() {
    return within(player(), 500, 'player').then(function (i) { return !!i && !!i.srcUri && i.contextUri !== DJ; }, function (e) { log('options menu:', e.message); return false; });
  }
  /* The playlist that plays, if the song can be added to it. Asked together with Sony's own question about the song.
     When Spotify does not answer in time the entry is there, and a press says it if the song is in already. */
  function listFor(row) {
    if (!pref('playlistControl')) return Promise.resolve('');
    return listThatPlays().then(function (list) {
      if (!row || !row.uri || !addsTo(list, row)) return '';
      return within(gql(Q_CURATED, { uris: [row.uri], contextUri: list }), 700, 'in the playlist').then(function (d) { return path(d, 'lookupEntities.0.isCurated') ? '' : list; },
        function (e) { log('options menu:', e.message); return list; });
    });
  }
  function addEntry(Button, id, row, list) {
    var name = listName(list);
    return ReactLib.createElement(Button, { label: name ? 'Add to "' + name + '"' : 'Add to the playlist that plays', testID: id + '-option-add-to-playing-playlist', onPress: function () { addToPlaying(row.uri, list); } });
  }
  /* Saves in line and puts the next songs back if Spotify mixes them anew, as pressPlus does. `gone`: the song is taken
     out, so it is not among them any more, unless it was queued. With no song on the PS5 there is nothing to keep, and
     waiting for one took more than a second. */
  function withQueueKept(list, uri, save, gone) {
    var k = null;
    return inLine(function () {
      return within(player(), 500, 'player').then(function (i) { return !i || !i.srcUri; }, function () { return false; }).then(function (silent) { return silent ? null : settled(8); }).then(function (p) {
        if (!p || p.context_uri !== list) return; /* Something else plays by now. */
        if (keeping && keeping.now === p.track.uri && sameList(keeping.p, p)) k = keeping;
        else k = keeping = planFrom(p, path((p.prev_tracks || []).slice(-1)[0], 'uri') || '');
        k.run = null;
        k.sure = !gone && (k.sure || !k.since);
        if (gone) k.next = k.next.filter(function (t) { return t.uri !== uri || t.provider === 'queue'; });
        else k.added = uri;
        startTrail(p);
      }).catch(function () {}).then(save);
    }).then(function () { if (k && keeping === k) keepQueue(k); }, function (e) { if (k && keeping === k) keeping = null; throw e; });
  }
  function saveSong(uri, list) {
    return withQueueKept(list, uri, function () {
      return gql(M_SAVE, { uri: uri, constrainedMode: { contextUri: list } }, true).then(function (r) {
        if (!path(r, 'curateItems.responses.0.context.data')) throw new Error('Spotify did not save the change');
      });
    }).then(function () { if (plus[list + uri]) plus[list + uri].added = true; });
  }
  /* The number of songs on a playlist's tile. It is asked once per session, so after a change it is counted on here:
     for the next shelves, for those kept for the next start, and on the tiles that are shown. */
  function countOn(list, by) {
    var known = counts[list] != null ? counts[list] : path(findItem(list), 'total');
    if (known == null || !by) return;
    var now = counts[list] = Math.max(0, known + by), v = menu;
    function renew(tiles) {
      return (tiles || []).some(function (x) { return x && x.uri === list; }) ? tiles.map(function (x) { return x && x.uri === list ? Object.assign({}, x, { total: now }) : x; }) : tiles;
    }
    ((homeCache && homeCache.shelves) || []).forEach(function (s) { s.items.forEach(function (i) { if (i.uri === list) i.total = now; }); });
    if (homeCache && !homeCache.saved) saveShelves(homeCache.shelves);
    if (!v) return;
    try {
      (path(v, 'state.playlistsSections') || []).concat((choosing && choosing.was) || []).forEach(function (row) { row.sections = renew(row.sections); });
      var shown = v.state.playlistItemsData, tiles = renew(shown);
      if (tiles === shown || !v.playlistDs) return;
      v.setState({ playlistItemsData: tiles, playlistDataSource: v.playlistDs.cloneWithRows(tiles, Object.keys(tiles)) });
      v.refreshHomeStrandPlaylists();
    } catch (e) { log('song count:', e.message); }
  }
  function listChanged() { dropPages(); showSmart(); refreshTwice(); }
  function addToPlaying(uri, list) {
    var name = listName(list) || 'the playlist';
    return gql(Q_CURATED, { uris: [uri], contextUri: list }).then(function (d) {
      if (path(d, 'lookupEntities.0.isCurated')) { tell('Already in ' + name + '.'); return; }
      return saveSong(uri, list).then(function () {
        countOn(list, 1);
        listChanged();
        log('added to the playlist');
        if (pref('confirm')) tell('Added to ' + name + '.');
      });
    }).catch(function (e) { log('playlist:', e.message); tell('Could not add the song to ' + name + '.'); });
  }

  /* An album goes in song by song, in its order, without those that are in the playlist already. */
  var AT_ONCE = 50;
  function albumSongs(uri) {
    var all = [];
    function go(offset) {
      return loadTracks(uri, offset, AT_ONCE).then(function (t) {
        all = all.concat(t.items.map(function (i) { return i.uri; }));
        return t.items.length && offset + AT_ONCE < t.total ? go(offset + AT_ONCE) : all;
      });
    }
    return go(0);
  }
  function notInList(uris, list) {
    var out = [];
    function go(at) {
      var some = uris.slice(at, at + AT_ONCE);
      if (!some.length) return out;
      return gql(Q_CURATED, { uris: some, contextUri: list }).then(function (d) {
        var known = path(d, 'lookupEntities') || [];
        if (known.length !== some.length) throw new Error('not known what is in the playlist');
        some.forEach(function (uri, n) { if (!path(known[n], 'isCurated')) out.push(uri); });
        return go(at + AT_ONCE);
      });
    }
    return Promise.resolve(go(0));
  }
  function addAlbum(album, list) {
    var name = listName(list) || 'the playlist', done = 0, all = 0;
    return albumSongs(album).then(function (uris) {
      if (!uris.length) throw new Error('no songs in the album');
      return notInList(uris, list);
    }).then(function (uris) {
      all = uris.length;
      if (!all) { tell('Already in ' + name + '.'); return; }
      return uris.reduce(function (before, uri) {
        return before.then(function () { return saveSong(uri, list); }).then(function () { done++; });
      }, Promise.resolve()).then(function () {
        log('album added to the playlist,', done, 'songs');
        if (pref('confirm')) tell('Added to ' + name + ': ' + done + (done === 1 ? ' song.' : ' songs.'));
      });
    }).catch(function (e) {
      log('playlist:', e.message);
      tell(done ? 'Only ' + done + ' of ' + all + ' songs were added to ' + name + '.' : 'Could not add the album to ' + name + '.');
    }).then(function () { if (done) { countOn(list, done); listChanged(); } });
  }

  /* ---- "Playlist control", a setting: "Add to playlist" and "Remove from this playlist" in the Options menu ----
     The library also has playlists of other people, so Spotify is asked who owns them: many in one request, and each
     playlist once. Those that start with 37i9dQ are made by Spotify. */
  var owners = {};
  function askOwners(uris) {
    var ask = uris.filter(function (uri) { return !owners[uri]; }), all = [];
    while (ask.length) all.push(ask.splice(0, AT_ONCE));
    return Promise.all(all.map(function (some) {
      return gql(Q_OWNER, { uris: some }).then(function (d) {
        (path(d, 'lookupEntities') || []).forEach(function (e, n) { var user = path(e, 'typedEntity.data.ownerV2.data.username'); if (user) owners[e.uri || some[n]] = user; });
      });
    }));
  }
  function isMine(list) { return !!session && !!session.user && owners[list] === session.user; }
  function ownLists() {
    var row = ((homeCache && homeCache.shelves) || []).filter(function (s) { return s.id === LIBRARY_ID; })[0];
    var lists = row ? row.items.filter(function (i) { return isPlaylist(i) && i.uri.indexOf(':37i9dQ') < 0; }) : [];
    return within(askOwners(lists.map(function (i) { return i.uri; })), 4000, 'owners').catch(function (e) { log('own playlists:', e.message); }).then(function () {
      return lists.filter(function (i) { return isMine(i.uri); });
    });
  }

  /* "Add to playlist" makes the menu a page to choose from: one row on the left, and on the right only the user's own
     playlists. X adds, Back leaves it as it was. Both lead to "Your Playlists" in the whole menu.
     `rows`: what the menu shows meanwhile, `was`: what it had. Sony can load the rows anew at any time. Then they are
     not ours any more, and a press has to open a playlist and not add to it. */
  var CHOOSE_ID = 'spcard-choose', choosing = null, chooseAsk = 0, chooseName = '';
  function choosingIn(v) {
    if (choosing && (choosing.menu !== v || path(v, 'state.playlistsSections') !== choosing.rows)) choosing = null;
    return choosing;
  }
  function canChoose(row) {
    var type = row && row.serviceName === 'spotify' && row.id !== 'spcard-shuffle' ? uriType(row.uri) : '';
    return !!menu && pref('playlistControl') && (type === 'track' || type === 'episode' || type === 'album');
  }
  function chooseEntry(Button, id, row) {
    return ReactLib.createElement(Button, { label: S.chooseTitle || 'Add to playlist', testID: id + '-option-add-to-playlist', onPress: function () { openChoice(row); } });
  }
  function openChoice(row) {
    var v = menu, ask = ++chooseAsk, from = String(row.context || ''), inside = from.indexOf(MARK + NEXT) < 0 ? from.split(MARK)[0] : '';
    var item = { uri: row.uri, name: row.name || path(songs[row.uri] || findItem(row.uri), 'name') || '' };
    /* The Options menu closes first and gives the focus back. */
    return Promise.all([ownLists(), pause(200)]).then(function (r) {
      var was = path(v, 'state.playlistsSections'), rows = findExport('strandCardToViewItems'), lists = r[0].filter(function (i) { return i.uri !== inside; });
      if (ask !== chooseAsk || !v || menu !== v || choosingIn(v)) return;
      if (!was || !was.length || !rows) throw new Error('the menu has no rows');
      if (!lists.length) { tell('There is no playlist of your own to add it to.'); return; }
      var like = was.filter(function (x) { return x.strandId === LIBRARY_ID; })[0] || was[0];
      var only = [Object.assign({}, like, { strandId: CHOOSE_ID, name: S.chooseTitle || 'Add to playlist', sections: rows(lists.map(function (i) { return card(i); }), 'spotify') })];
      leavePlayer(); /* From "Next up": the page would open behind the player. */
      if (v.state.tracklistModel) v.clearTracklistDataSource();
      chooseName = item.name;
      v.setState({ playlistsSections: only }, function () {
        choosing = { menu: v, rows: only, was: was, item: item };
        log('choosing one of', lists.length, 'playlists');
        showRows(v, only, 0, function () { v.focusPlaylists(); holdTiles(v); });
      });
    }).catch(function (e) { log('choosing a playlist:', e.message); tell('Could not show your playlists.'); });
  }
  /* As Back does it. While a song is being moved, the first Back only ends that. */
  function leavePlayer() {
    var p = view;
    if (!p) return;
    if (moving) endMoving(false);
    p.onHandleBack({});
    if (view === p) log('the player did not close');
  }
  /* When the list that had the focus goes away, the PS5 can give the focus to the mini player, also a little later. */
  function holdTiles(v) {
    HOLD.forEach(function (ms) {
      setTimeout(function () {
        try { if (choosingIn(v) && !view && sceneNow() === 'mini player view') v.focusPlaylists(); } catch (e) { log('focus:', e.message); }
      }, ms);
    });
  }
  /* Where the focus is, in the words of Sony's card. Other modules have a function of the same name. */
  function sceneNow() {
    var c = S.req && S.req.c;
    if (c) for (var k in c) { var x = c[k] && c[k].exports; try { if (x && x.LOCATION_SCENE && x.LOCATION_SCENE.MINI_PLAYER_VIEW === 'mini player view' && typeof x.getLocationScene === 'function') return x.getLocationScene(); } catch (e) {} }
    return '';
  }
  /* What is being added, on a line of its own below "Add to playlist". */
  function hookChoiceRow(Row) {
    var proto = Row && Row.prototype, draw = proto && proto.render;
    if (typeof draw !== 'function' || draw.__spcard) return;
    proto.render = function () {
      var r = draw.apply(this, arguments), text = path(r, 'props.children');
      if (!this.props || this.props.strandId !== CHOOSE_ID || !chooseName || !text) return r;
      function lines(text) {
        var line = { alignSelf: 'flex-start' };
        return [
          withProps(Object.assign({}, text, { key: 'what' }), { style: [].concat(text.props.style, line) }),
          withProps(Object.assign({}, text, { key: 'name' }), { style: [].concat(text.props.style, line, { fontWeight: 'normal', color: 'rgb(170, 170, 170)', marginTop: 4 }), numberOfLines: 2, ellipsizeMode: 'tail', children: chooseName })
        ];
      }
      if (text.props) return withProps(r, { style: [].concat(r.props.style, { height: 'auto', paddingVertical: 12 }), children: lines(text) });
      /* On 9.60: a line above, and then a box with an area with the text. */
      var box = Array.isArray(text) ? text[1] : null, area = path(box, 'props.children');
      text = path(area, 'props.children');
      if (!text || !text.props) return r;
      area = withProps(area, { style: [].concat(area.props.style, { height: 'auto', flexDirection: 'column', alignItems: 'flex-start' }), children: lines(text) });
      return withProps(r, { children: [r.props.children[0], withProps(box, { style: [].concat(box.props.style, { height: 'auto', paddingVertical: 12 }), children: area })] });
    };
    proto.render.__spcard = true;
  }
  function showRows(v, rows, at, then) {
    Promise.resolve(v.updateShelvesDataSource(rows)).then(function () {
      v.updatePlaylistDataSource(at);
      v.forcePlaylistsFocusToTop();
      /* The lists take a moment until they have the new rows and can take the focus. */
      setTimeout(function () { try { if (menu === v && path(v, 'state.playlistsSections') === rows) then(); } catch (e) { log('focus:', e.message); } }, 100);
    }).catch(function (e) { log('menu rows:', e.message); });
  }
  function endChoice(v) {
    var was = choosing.was, at = 0;
    choosing = null;
    was.forEach(function (x, n) { if (x.strandId === LIBRARY_ID) at = n; });
    v.setState({ playlistsSections: was }, function () {
      if (lastFound()) showFound(); /* A search that ended meanwhile. */
      rename();
      showRows(v, was, at, function () { holdRow(v, was, at); });
    });
  }
  /* The left list gets the focus about 150 ms after it is asked to, and the PS5 then picks the row next to the tile
     that had it. So the row is set again after that, unless the user has gone on meanwhile. */
  var HOLD = [120, 250, 450], held = null;
  function holdRow(v, rows, at) {
    var mine = held = { at: at }, there = false;
    function set() {
      var list = v.shelvesListRef;
      if (list && typeof list.setFocusIndex === 'function') list.setFocusIndex({ itemIndex: at, sectionIndex: 0, animated: false, forceSetFocus: true });
    }
    v.focusShelvesList();
    set();
    HOLD.forEach(function (ms, n) {
      setTimeout(function () {
        try {
          if (held !== mine) return;
          var onLeft = !!v.state.shelvesFocused, left = there && !onLeft;
          there = there || onLeft;
          if (left || menu !== v || view || choosing || v.state.tracklistModel || v.state.playlistsSections !== rows) { held = null; return; }
          set();
          if (n === HOLD.length - 1) held = null;
        } catch (e) { held = null; log('focus:', e.message); }
      }, ms);
    });
  }
  function chosen(v, list) {
    var item = choosing.item;
    endChoice(v);
    note('PRESS add to playlist:', titleOf(item.uri));
    if (uriType(item.uri) === 'album') addAlbum(item.uri, list); else addToPlaying(item.uri, list);
  }
  function shortTitle(name) { return name.length > 30 ? name.slice(0, 28).replace(/[\uD800-\uDBFF]$/, '') + '\u2026' : name; }

  /* "Remove from this playlist", in a playlist that is open in the menu. Only when Spotify has said that it is the
     user's own. Not in the player: "Next up" has "Remove from queue". */
  function removableFrom(row) {
    var from = String((row && row.context) || ''), list = from.split(MARK)[0];
    if (!pref('playlistControl') || !menu || view || !oneSong(row) || uriType(list) !== 'playlist' || from.indexOf(MARK + NEXT) >= 0 || list.indexOf(':37i9dQ') > 0) return Promise.resolve('');
    return within(askOwners([list]), 700, 'owner').then(function () { return isMine(list) ? list : ''; }, function (e) { log('owner:', e.message); return ''; });
  }
  function removeEntry(Button, row, list, at) {
    return ReactLib.createElement(Button, { label: S.takeOutTitle || 'Remove from this playlist', testID: 'tracklist-option-remove-from-playlist', onPress: function () { removeFrom(row.uri, list, at); } });
  }
  function removeFrom(uri, list, at) {
    var name = listName(list) || 'the playlist';
    note('PRESS remove from playlist:', titleOf(uri));
    return withQueueKept(list, uri, function () {
      return gql(M_REMOVE, { uri: uri, constrainedMode: { contextUri: list } }, true).then(function (d) {
        if (!path(d, 'uncurateItems.responses.0.context.data')) throw new Error('Spotify did not save the change');
      });
    }, true).then(function () {
      if (plus[list + uri]) plus[list + uri].added = false;
      var left = (listTotals[list] || 0) - 1;
      dropPages();
      if (opened && opened.uri === list) opened.taken++;
      countOn(list, -1);
      showSmart();
      log('removed from the playlist');
      if (pref('confirm')) tell('Removed from ' + name + '.');
      return takeRow(uri, list, at, 40).catch(function (e) { log('the open list:', e.message); return false; }).then(function (done) {
        if (done) return;
        delete trackOrder[list];
        delete listTotals[list];
        openAgain(list, left);
      });
    }).catch(function (e) { log('playlist:', e.message); tell('Could not remove the song from ' + name + '.'); });
  }
  /* Takes the song out of the open list, which stays where it is. Every row knows its place in the playlist, and those
     below the song are one too far now: a press would play the wrong song. So they are counted anew. The next page also
     starts one song earlier (`taken`, see listDetail). One that is just loading comes in first. `at`: Sony's list. */
  function takeRow(uri, list, at, waits) {
    var v = menu;
    if (loadingMore[list] && waits > 0) return pause(50).then(function () { return takeRow(uri, list, at, waits - 1); });
    if (!v || view || !showsList(v, list)) return Promise.resolve(false);
    var rows = v.state.tracklistModel, gone = -1, copies = 0;
    rows.forEach(function (x, n) { if (x && x.uri === uri) { gone = n; copies++; } });
    /* Spotify is not told which copy goes. */
    if (copies !== 1) return Promise.resolve(false);
    var place = parseInt(String(rows[gone].context).split(MARK)[1], 10), order = trackOrder[list];
    var rest = rows.filter(function (x, n) { return n !== gone; }).map(function (x) {
      var c = String(x.context).split(MARK), n = parseInt(c[1], 10);
      return n > place ? Object.assign({}, x, { context: c[0] + MARK + (n - 1) }) : x;
    });
    if (!rest.some(function (x) { return x.id !== 'spcard-shuffle'; })) return Promise.resolve(false);
    if (order && order[place] === uri) order.splice(place, 1); else delete trackOrder[list];
    if (listTotals[list]) listTotals[list]--;
    var to = at ? Math.min(at.focusedIndex > gone ? at.focusedIndex - 1 : at.focusedIndex, rest.length - 1) : -1, target = v.state.targetContext;
    if (to >= 0) at.focusedIndex = to;
    v.setScreenState({ tracklistModel: rest, refreshTracklist: (v.state.refreshTracklist || 0) + 1, targetContext: target && target.contextTotal > 0 ? Object.assign({}, target, { contextTotal: target.contextTotal - 1 }) : target });
    /* The focus was on the row that is gone. */
    if (to >= 0) setTimeout(function () { try { if (menu === v && !view && v.state.tracklistModel === rest && !v.state.shelvesFocused) focusBack(at, at.focusedIndex, at.focusedIndex); } catch (e) { log('focus:', e.message); } }, 100);
    return Promise.resolve(true);
  }
  /* Where that is not possible, the list is closed and opened again, as by hand. `opened`: the playlist opened last.
     `stale`: one that could not be closed, because the player was opened meanwhile. Back from there closes it. */
  var opened = null, stale = '', loadingMore = {};
  function takenFrom(list) { return opened && opened.uri === list ? opened.taken : 0; }
  function showsList(v, list) { return !!list && (path(v, 'state.tracklistModel') || []).some(function (x) { return String(x && x.context).split(MARK)[0] === list; }); }
  function openAgain(list, left) {
    var v = menu;
    if (view) { stale = list; return; }
    if (!v || !showsList(v, list)) return;
    v.clearTracklistDataSource();
    setTimeout(function () {
      try {
        if (menu !== v || view || v.state.tracklistModel) return;
        v.focusPlaylists();
        if (left > 0 && opened && opened.uri === list) opened.again();
      } catch (e) { log('opening again:', e.message); }
    }, 100);
  }

  /* "Do not show this in smart shuffle", as the X in Spotify's own apps: the player gets the signal "minus" and goes on
     to the next song. The next songs are kept as they were. */
  var hiding = false;
  function pressMinus() {
    note('PRESS X:', titleOf(playing), hiding ? '(still busy, ignored)' : '');
    if (hiding || plusNow() !== 'add' || plusSong().busy) return;
    var uri = playing, k = null;
    hiding = true;
    return inLine(function () {
      var was = songStarts;
      return settled(8).then(function (p) {
        if (p.track.uri !== uri) throw new Error('the song is over');
        k = keeping && keeping.now === uri && sameList(keeping.p, p) ? keeping : planFrom(p, '');
        k.run = null;
        k.sure = false;
        k.last = '';
        k.next = k.next.filter(function (t) { return t.uri !== uri; });
        keeping = k;
        startTrail(p); /* Going back at once would find a queue that is not right yet. */
        return command({ endpoint: 'signal', signal_id: 'minus' }, true);
      }).then(function () {
        if (trail) { trail.hidden = uri; trail.back = trail.back.filter(function (x) { return x !== uri; }); }
        log('hidden from smart shuffle');
        return settled(6, was).catch(function (e) {
          if (playing !== uri) return settled(15, was);
          log('the player stayed, skipping');
          return command({ endpoint: 'skip_next' }, true).then(function () { return settled(15, was); });
        }).catch(function (e) { log('after hiding:', e.message); });
      });
    }).then(function () { if (k && keeping === k) keepQueue(k); }, function (e) {
      if (k && keeping === k) keeping = null;
      log('hiding:', e.message);
      tell('Could not hide the song.');
    }).then(function () { hiding = false; });
  }
  /* Copies of Sony's "..." button, left of the volume. They have places of their own, so the others stay where they are.
     Theirs are 123.2 apart, and the first one starts at 213.6. That leaves room for two only if they are closer together. */
  function plusButton(more) {
    var now = plusNow();
    if (!now) return null;
    function button(id, left, icon, label, press) {
      return element(NativeLib.View, { key: id, style: { position: 'absolute', left: left, top: 0, width: 72, height: 72 } }, ReactLib.createElement(more.type, Object.assign({}, more.props, {
        testID: 'spcard-' + id, icon: icon, disabled: false, focusable: true, accessibilityLabel: label,
        onPress: function () { press(); }, onFocus: function () { plusFocus = id; }, onBlur: function () { if (plusFocus === id) plusFocus = ''; }
      })));
    }
    var added = now === 'added', all = [button('plus', 92.8, added ? 'done_checked' : 'add', added ? 'Remove from this playlist' : 'Add to this playlist', pressPlus)];
    if (!added) all.unshift(button('minus', 0, 'close', 'Do not show this in smart shuffle', pressMinus));
    return element(NativeLib.View, { style: { position: 'absolute', left: 28, top: 0, width: 164.8, height: 72 } }, all);
  }
  /* ---- Lyrics, in a panel beside the player ----
     From Spotify, which gives most songs a time for each line. `lyrics`: what is known, by song. `state`: loading, ready,
     none or failed. `tops`: where each line starts, as drawn. `clock`: how far the song is; Sony's page only says so now
     and then, so it is counted on from there. */
  var LYRICS = 'https://spclient.wg.spotify.com/color-lyrics/v2/track/';
  /* Beside the card, as high as it is, in the measures of the whole screen. `left` goes with the card: Sony puts that above
     its button, which can be anywhere in the row, but at most at 796. The panel only has room when it is at `CARD_ROOM`
     or further left, so the card moves there while the panel is shown. */
  var CARD = 1040, CARD_GAP = 24, CARD_ROOM = 172, cardMove = { by: 0, left: CARD_ROOM, x: null, draw: null };
  var PANEL = { left: CARD_ROOM + CARD + CARD_GAP, bottom: 190, width: 612, height: 810, edge: 40, above: 200 }, LINE = 50, LINE_GAP = 22, panelLayer = false;
  /* A line lights up this much before the player's time gets there. The user tried 200
     and went back to 300. A line that is lit stays so when the time is corrected by less than `STAY`, else it would jump back and forward again. */
  var EARLY = 300, STAY = 400;
  var lyrics = {}, lyricsKept = [], lyricsOpen = false, micFocus = false, clock = { ms: 0, at: 0, runs: false }, stepTimer = null, scroll = { y: null, to: 0, song: '', view: null, drift: null };

  function setClock(ms, runs) { clock = { ms: ms, at: Date.now(), runs: runs }; }
  function songTime() { return clock.ms + (clock.runs ? Math.max(0, Date.now() - clock.at) : 0); }
  /* Measured on 13.60 against the exact position Spotify's server has while paused (probe 63):
     - At each pause and resume Sony's time is cut to whole seconds and goes on from there, so after a resume it is up to
       a second behind the sound. The song itself goes on where it was. So then the clock here counts and Sony's does not.
     - A skip goes to a whole second and the song goes on 0.6 s after the press. Sony's time gets to the next second
       `SKIPPED` + 1000 after the press, and it is what everything here is measured by. */
  var SKIPPED = 885, PAUSES = 70, BEHIND = 280, timeSure = false, timeResumed = false, toldAt = 0, skippedAt = 0, polledAt = 0, songLength = 0;
  /* `timeWhole`: the song stands at a whole second, as at its start and after a skip. Then a resume does no harm. */
  var timeWhole = true;
  function farOff(ms, now) { return timeSure || timeResumed ? ms - now > 600 || now - ms > 2100 : ms - now > 300 || now - ms > 1300; }
  function movedTo(ms, runs) {
    setClock(ms, runs);
    if (Date.now() - skippedAt < 3000) clock.at = Math.max(clock.at, skippedAt + SKIPPED);
    timeSure = timeResumed = false;
    timeWhole = true;
  }
  /* The player says at once when it pauses and goes on. */
  function soundOn(runs) {
    toldAt = Date.now();
    var changed = clock.runs !== runs;
    if (changed) setClock(songTime() + (runs ? 0 : PAUSES), runs);
    if (runs) { if (changed) timeResumed = !timeWhole; return; }
    timeWhole = false;
    if (!timeSure && view) { var told = toldAt, uri = playing; setTimeout(function () { askPaused(told, uri); }, 0.7 * S.second); }
  }
  /* Paused before the time was known exactly: Spotify's server has it. */
  function askPaused(told, uri) {
    function same() { return told === toldAt && uri === playing && !clock.runs; }
    if (!same()) return;
    authed(function (t) { return spotify(STATE, t); }).then(function (r) {
      var p = path(r, 'player_state'), ms = p && Number(p.position_as_of_timestamp);
      if (!same() || !p.is_paused || path(p, 'track.uri') !== uri || !(ms >= 0)) return;
      note('lyrics: paused at', ms, 'counted', Math.round(songTime()));
      setClock(Math.max(0, ms - BEHIND), false);
      timeSure = true;
    }).catch(function (e) { log('lyrics, paused:', e.message); });
  }
  /* Skips. Many fast ones confuse the player on 13.60: it drops most of them, and one can be counted without being heard,
     so that Sony's time and Spotify's server were 9 s ahead of the sound until the song ended (2026-12-30). So only the
     first press goes to the player at once. Those that follow are added up, and one jump to the final place is sent when
     nobody has pressed for `QUIET` and the jump before is over (`SETTLED`). `at` is the last press, `sent` the last jump. */
  var QUIET = 300, SETTLED = 1100, burst = null, aimUntil = 0, rawTime = null;
  /* The place is known before the player says so. Its answers count again once it had the time to get there. */
  function aim(ms, late, exact) {
    skippedAt = Date.now() + late;
    setClock(ms, clock.runs);
    clock.at = skippedAt + SKIPPED;
    /* Sony's time only has the whole second of an exact place, and stays behind by the rest. So the clock here counts. */
    timeSure = false;
    timeResumed = !!exact;
    timeWhole = !exact;
    aimUntil = skippedAt + 600;
    if (lyricsOpen && view) followTime();
  }
  function dropBurst() {
    if (burst) clearTimeout(burst.timer);
    burst = null;
    aimUntil = 0;
  }
  /* `late`: how long until the jump, or less than 0 when it was already sent. */
  function placeBurst(b, late) {
    var end = b.length > 2000 ? Math.floor(b.length / 1000) * 1000 - 1000 : Infinity;
    b.to = Math.max(0, Math.min(end, b.base + b.by));
    b.by = b.to - b.base;
    aim(b.to, late, b.exact);
    /* Sony's progress bar shows the place at once too, as it does with a time the player tells. */
    if (menu && typeof menu.setScreenState === 'function') try { menu.setScreenState({ progressMs: b.to }); } catch (e) { log('skip, progress bar:', e.message); }
  }
  function untilNext(b) { return Math.max(QUIET, b.sent + SETTLED - Date.now()); }
  function planBurst(b) {
    clearTimeout(b.timer);
    if (b.sending || b.to === b.last) return;
    b.timer = setTimeout(function () { sendBurst(b).catch(function (e) { log('skip:', e.message); }); }, untilNext(b));
  }
  /* A song that is started while it already plays has no length for Sony, and a skip forward ends at 0:00. Spotify itself
     knows the length, so then it does the skips. The song goes on about 0.15 s later that way (probe 69). */
  function sendBurst(b) {
    if (b !== burst || b.song !== songStarts) return Promise.resolve(null);
    b.last = b.to;
    b.sent = Date.now();
    b.sending = true;
    var sony = b.length && !b.exact;
    aim(b.to, sony ? 0 : 155, b.exact);
    note('SKIP to', b.to, sony ? '' : 'by Spotify');
    function bySony() { return Promise.resolve(rawTime({ time: b.to, srcId: b.srcId })); }
    var p = sony ? bySony() : command({ endpoint: 'seek_to', value: b.to }, true);
    if (b.exact && b.length) p = p.catch(function (e) {
      if (b !== burst || b.song !== songStarts) throw e;
      log('Spotify did not go there, Sony does:', e.message);
      b.exact = false;
      aim(b.to, 0);
      return bySony();
    });
    function over() { b.sending = false; if (b === burst) planBurst(b); }
    return p.then(function (r) { over(); return r; }, function (e) { over(); throw e; });
  }
  function skipBy(by, sony) {
    var now = Date.now(), b = burst, done = { result: 0, serviceType: SPOTIFY_SERVICE };
    if (b && b.song === songStarts && (b.sending || now - Math.max(b.at, b.sent) < 1500)) {
      b.at = now;
      b.by += by;
      if (b.base !== undefined) { placeBurst(b, untilNext(b)); planBurst(b); }
      return Promise.resolve(done);
    }
    dropBurst();
    b = burst = { song: songStarts, at: now, sent: now, by: by, length: songLength, sending: false };
    skippedAt = now;
    timeSure = timeResumed = false;
    var where = player().catch(function () { return null; }), first = songLength > 0 ? Promise.resolve(sony()) : null;
    if (first) first.catch(function () { if (burst === b) burst = null; });
    return where.then(function (i) {
      if (b !== burst || b.song !== songStarts) return first || done; /* Another song by now, or a place on the bar. */
      var track = i && uriType(i.srcUri) === 'track';
      if (!i || !(i.progressMs >= 0) || (!(i.durationMs > 0) && !(track && i.durationMs === 0))) { if (burst === b) burst = null; return first || sony(); }
      songLength = b.length = i.durationMs;
      b.srcId = i.srcId;
      b.base = Math.floor(i.progressMs / 1000) * 1000;
      var all = b.by;
      b.by = by;
      placeBurst(b, b.sent - Date.now());
      if (!first && b.length) first = Promise.resolve(sony());
      if (!first) first = sendBurst(b);
      else b.last = b.to;
      if (all !== by) { b.by += all - by; placeBurst(b, untilNext(b)); planBurst(b); }
      return first;
    });
  }
  /* To a place that is known already. It goes the same way as the skips, so that several soon after each other become one.
     Spotify does it: it gets there to the millisecond, and Sony's own call only to the whole second (probe 73). */
  function goToTime(ms) {
    function go() {
      var now = Date.now(), b = burst && burst.song === songStarts && burst.base !== undefined ? burst : null;
      if (!b) { var sent = burst ? burst.sent : 0; dropBurst(); b = burst = { song: songStarts, sent: sent, sending: false }; }
      b.at = now;
      b.length = songLength;
      b.base = ms;
      b.by = 0;
      b.last = undefined;
      b.exact = true;
      if (b.sending || now - b.sent < SETTLED) { placeBurst(b, untilNext(b)); planBurst(b); return null; }
      clearTimeout(b.timer);
      placeBurst(b, 0);
      return sendBurst(b);
    }
    if (songLength > 0) return Promise.resolve(go());
    var was = songStarts;
    return player().then(function (i) {
      if (!i || was !== songStarts) return null;
      if (i.durationMs > 0) songLength = i.durationMs;
      return go();
    });
  }
  function watchSkips(media) {
    var seek = media && media.SeekMedia, time = media && media.SetMediaTime;
    if (typeof seek !== 'function' || typeof time !== 'function' || seek.__spcard) return;
    rawTime = function (a) { return time.call(media, a); };
    /* Music from USB and other services are left to Sony. */
    function ours() { var t = path(menu, 'state.serviceType'); return t === undefined || t === SPOTIFY_SERVICE; }
    function skip(a) {
      var self = arguments;
      function sony() { return seek.apply(media, self); }
      return a && a.offset && ours() ? skipBy(a.offset, sony) : sony();
    }
    /* A place on the progress bar. */
    function place(a) {
      var self = arguments;
      if (!ours()) return time.apply(media, self);
      dropBurst();
      if (a && a.time >= 0) aim(Math.floor(a.time / 1000) * 1000, songLength > 0 ? 0 : 155);
      if (songLength > 0 || !a || !(a.time > 0)) return time.apply(media, self);
      return player().catch(function () { return null; }).then(function (i) {
        if (!i || i.durationMs !== 0 || uriType(i.srcUri) !== 'track') return time.apply(media, self);
        return command({ endpoint: 'seek_to', value: a.time }, true).then(function () { return { result: 0, srcId: i.srcId, serviceType: SPOTIFY_SERVICE }; });
      });
    }
    skip.__spcard = place.__spcard = true;
    try { media.SeekMedia = skip; media.SetMediaTime = place; } catch (e) {}
  }
  /* Just after a song change Sony can still report how far the song before was. */
  function songBefore(ms) { var since = Date.now() - startedAt; return since < S.second && ms > since + 1000; }
  /* Reported times can be a little old or without their milliseconds. So only a later one counts, or one that is far off. */
  function heardTime(ms, runs) {
    if (typeof ms !== 'number' || !(ms >= 0)) return;
    var now = songTime();
    if (songBefore(ms)) ms = now;
    if (Date.now() - toldAt < 500) runs = clock.runs;
    /* While the player itself is asked, only its answers count: the page can still say the time from before a skip. */
    if (Date.now() - polledAt < 2500 || Date.now() < aimUntil) { if (runs !== clock.runs) setClock(now, runs); return; }
    if (timeSure || timeResumed ? farOff(ms, now) : now - ms > 1600 || ms - now > 1600) return movedTo(ms, runs);
    if (!timeSure && !timeResumed && ms > now) setClock(ms, runs);
    else if (runs !== clock.runs) setClock(now, runs);
  }

  /* Sony only has whole seconds, always rounded down, so a line could come up to a second late. But the player itself
     goes on by one each second, and the moment it does is exact. So while the panel is open it is asked often enough to
     catch that moment. Spotify's server is no help: just after a song starts it is up to 0.6 s ahead of the sound. */
  var tickTimer = null, tickAt = 0, tickRun = 0;
  function followTime() {
    if (tickTimer && Date.now() - tickAt < 5000) return;
    if (tickTimer) { note('lyrics: the player did not answer, asked again'); clearTimeout(tickTimer); }
    var was = null, run = ++tickRun, count = 0;
    note('lyrics: following the time');
    function again(ms) { if (run === tickRun) { tickAt = Date.now(); tickTimer = setTimeout(look, ms); } }
    function heard(i) {
      if (run !== tickRun) return;
      if (Date.now() < aimUntil) { was = null; return again(100); }
      var got = Date.now(), ms = i && i.srcUri === playing ? i.progressMs : -1, before = was, now = songTime();
      was = null;
      if (!(ms >= 0) || songBefore(ms)) return again(200);
      polledAt = got;
      var plays = !!i.isPlaying, late = got - toldAt < 500; /* Just after a press the player can still say the old state. */
      if (!plays && !late && !timeSure && !timeResumed) {
        if (clock.runs || now < ms || now >= ms + 1000) setClock(Math.max(ms, Math.min(ms + 999, now)), false);
        return again(200);
      }
      if ((timeSure || timeResumed) && farOff(ms, now)) movedTo(ms, late ? clock.runs : plays);
      else if (!late && plays !== clock.runs) { if (plays) timeResumed = !timeWhole; setClock(now, plays); }
      if (!clock.runs || !plays) return again(late ? 50 : 200);
      if (timeResumed) return again(400);
      was = { ms: ms, at: got };
      if (before && ms - before.ms === 1000 && got - before.at < 250) {
        var at = ms + (got - before.at) / 2, off = at - now, close = clock.runs && Math.abs(off) < 100;
        setClock(close ? now + off / 3 : at, true);
        timeSure = true;
        timeResumed = false;
        if (!close || count++ % 5 === 0) note('lyrics: at', Math.round(at), close ? 'off by' : 'corrected by', Math.round(off));
        was = null;
        return again(close ? 1700 : 600);
      }
      if (!timeSure && farOff(ms, now)) movedTo(ms, true); /* Moved in the song. */
      again(50);
    }
    function look() {
      if (!lyricsOpen || !view) { tickTimer = null; return; }
      if (Date.now() < aimUntil) { was = null; return again(100); } /* Between a skip and its end the player says old times. */
      player().then(heard).catch(function (e) { log('lyrics, time:', e.message); again(S.second); });
    }
    tickAt = Date.now();
    again(0);
  }

  /* What Sony's page says when it is drawn. It is drawn for other reasons too, and then its time is an old one. */
  var pageSaid = { view: null, ms: 0, runs: false };
  function pageTime(v, ms, runs) {
    var was = pageSaid;
    pageSaid = { view: v, ms: ms, runs: runs };
    if (was.view !== v && ms >= 0) { note('lyrics: player opened, page says', ms, 'counted', Math.round(songTime())); if ((timeSure || timeResumed) && !farOff(ms, songTime())) return; return setClock(songBefore(ms) ? songTime() : ms, runs); }
    if (was.runs !== runs && Date.now() - toldAt >= 500) { if (runs && !clock.runs) timeResumed = !timeWhole; if (runs !== clock.runs) setClock(songTime(), runs); }
    if (was.ms !== ms) heardTime(ms, runs);
  }

  function readLyrics(d) {
    var l = path(d, 'lyrics') || {}, synced = l.syncType === 'LINE_SYNCED' || l.syncType === 'SYLLABLE_SYNCED';
    var lines = (l.lines || []).map(function (x) { return { at: Number(x.startTimeMs) || 0, text: String(x.words || '').trim() || '\u266a' }; });
    function melody(n) { return lines[n] && lines[n].text === '\u266a'; }
    while (melody(lines.length - 1) && (!synced || lines.length === 1 || melody(lines.length - 2))) lines.pop();
    /* Spotify marks a melody between the lines, but not the one before the first. */
    if (synced && lines.length && !melody(0) && lines[0].at >= 4000) lines.unshift({ at: 0, text: '\u266a' });
    return { state: lines.length ? 'ready' : 'none', synced: synced, lines: lines, by: l.providerDisplayName || l.provider || '', tops: [], highs: [], sized: 0, fades: {}, drawn: {} };
  }
  function askLyrics() {
    var uri = playing, l = lyrics[uri];
    if (!uri || (l && l.state !== 'failed')) return drawLyrics();
    if (uriType(uri) !== 'track') { lyrics[uri] = { state: 'none' }; return drawLyrics(); }
    lyrics[uri] = { state: 'loading' };
    lyricsKept.push(uri);
    if (lyricsKept.length > 20) delete lyrics[lyricsKept.shift()];
    drawLyrics();
    authed(function (t) { return spotify(LYRICS + uri.split(':').pop() + '?format=json&vocalRemoval=false&market=from_token', t); }).then(readLyrics, function (e) {
      if (e.status !== 404) log('lyrics:', e.message);
      return { state: e.status === 404 ? 'none' : 'failed' };
    }).then(function (l) { lyrics[uri] = l; drawLyrics(); });
  }

  /* The height for the lines. Lyrics without times leave room for a note about that below them. */
  function linesHeight(l) { return PANEL.height - 2 * PANEL.edge - (l && l.state === 'ready' && !l.synced ? 36 : 0); }
  function lineNow() {
    var l = lyrics[playing], at = -1, ms = songTime() + EARLY;
    if (l && l.synced) for (var n = 0; n < l.lines.length && l.lines[n].at <= ms; n++) at = n;
    if (l && l.synced && l.lines[l.lit] && at === l.lit - 1 && ms > l.lines[l.lit].at - STAY) return l.lit;
    if (l) l.lit = at;
    return at;
  }
  /* During a melody three notes light up one after the other, until the next line. */
  function notesNow() {
    var l = lyrics[playing], n = lineNow(), x = n >= 0 && l.lines[n];
    if (!x || x.text !== '\u266a') return 0;
    var end = l.lines[n + 1] ? l.lines[n + 1].at : path(view, 'props.global.durationMs') || 0;
    return end > x.at ? Math.max(1, Math.min(3, 1 + Math.floor(3 * (songTime() + EARLY - x.at) / (end - x.at)))) : 3;
  }
  /* Lines fade out towards the edge of the panel and in again, by where they are at that moment. The console does that by
     itself while the lines move, without the script. Where a line is, is known once it has been drawn. */
  var FADE = 24;
  function fadeOf(l, n) {
    var top = l.tops[n], high = l.highs[n], room = linesHeight(l);
    if (top === undefined || !(high > 0) || high > room - 10) return 1;
    /* The same one again when only the look of the line changed, so that the console keeps what it is moving. */
    var key = n + ' ' + [top, high];
    return l.fades[key] || (l.fades[key] = scroll.y.interpolate({ inputRange: [-top - FADE, -top - 2, room - top - high + 2, room - top - high + FADE], outputRange: [0, 1, 1, 0], extrapolate: 'clamp' }));
  }
  /* What the panel and the button show, to draw them only when that changed. */
  function panelNow() { return lyricsOpen && view && forSpotify(view) ? [playing, (lyrics[playing] || {}).state, lineNow(), notesNow(), (lyrics[playing] || {}).sized, picking.on, picking.on && shownLine()].join(' ') : ''; }
  function micNow() {
    if (!panelLayer) return '';
    if (lyricsOpen) return 'hide';
    var l = lyrics[playing];
    return l && (l.state === 'ready' || l.state === 'loading') ? 'show' : '';
  }
  function micLive() { return micNow() + (canPick() ? ' pick' : '') + (picking.on || spotFocus ? ' picking' : ''); }

  /* ---- Picking a line: Right on the lyrics button goes into the lyrics, X lets the song go on from that line ----
     The focus itself goes to an unseen place on top of the button, and the card moves the mark from line to line. Tried on
     13.60: with that place in the panel the PS5 closed the whole card at Circle, whatever the answer was, because the panel
     is beside Sony's card and not in it (115). With the handlers around the button instead, the PS5 moved the focus down
     all the same (116), and with them on the place itself, too (117). See `pickPlace` for what keeps it there.
     `at`: the line with the mark. `reached`: the place got the focus. `pressed`: X was pressed, and the focus goes to the
     play button as soon as it is let go. It also goes there without a press for `IDLE` seconds. */
  var IDLE = 10, NOT_PICKING = { on: false, row: null, song: '', at: 0, pressed: false, reached: false, ended: false, tries: 0, timer: null }, picking = NOT_PICKING;
  var pickSpot = null, spotFocus = false, micButton = null;
  function canPick() { var l = lyrics[playing]; return !!(lyricsOpen && view && panelLayer && l && l.state === 'ready' && (l.synced || endOf(l) > 0)); }
  /* Lyrics without times have no line to pick. There, up and down only move the text, and no line stands out. */
  function onlyMoves() { var l = lyrics[playing]; return !!l && !l.synced; }
  function shownLine() { return picking.on ? picking.at : lineNow(); }
  function pickSound(id) { try { NativeLib.SystemSoundPS.playByID(id); } catch (e) {} }
  function pickAgain() { clearTimeout(picking.timer); picking.timer = setTimeout(function () { note('lyrics: no press, to the play button'); leaveLyrics('play'); }, IDLE * S.second); }
  function showPick() { try { scrollLyrics(); drawLyrics(); } catch (e) { log('lyrics, picking:', e.message); } }
  /* The player's own way to give the play button the focus: it does so when it is drawn and `initialFocus` is set. */
  function toPlay(row, tries) {
    try { if (row && 'initialFocus' in row) { row.initialFocus = true; row.forceUpdate(); row.initialFocus = false; } } catch (e) { log('play button:', e.message); }
    setTimeout(function () {
      if (!(micFocus || spotFocus) || !view || picking.on) return;
      if (tries < 3) return toPlay(row, tries + 1);
      log('play button: did not get the focus');
    }, 150);
  }
  function enterLyrics(row) {
    if (picking.on || !canPick()) return;
    var me = picking = { on: true, row: row, song: playing, at: onlyMoves() ? topLine(lyrics[playing]) : Math.max(0, lineNow()), pressed: false, reached: false, ended: false, tries: 0, timer: null };
    note('PRESS into the lyrics, line', picking.at);
    pickSound('psfx_focus_move');
    pickAgain();
    showPick();
    (function focus() {
      if (picking !== me || me.reached) return;
      if (me.tries++ === 4) { log('lyrics: the place on the button did not get the focus'); return leaveLyrics(''); }
      try { if (pickSpot) pickSpot.focus(); } catch (e) { log('lyrics, focus:', e.message); }
      setTimeout(focus, 120);
    })();
  }
  /* `to`: 'play', 'mic' or '' for nowhere, when the focus is somewhere else already. */
  function leaveLyrics(to) {
    var row = picking.row, l = lyrics[playing];
    if (!picking.on) return;
    clearTimeout(picking.timer);
    /* The text stays where the user left it, and goes on with the song from there. */
    if (l && !l.synced && picking.song === playing) l.byHand = Math.min(endOf(l), topOf(l, picking.at)) - songTop(endOf(l));
    picking = NOT_PICKING;
    showPick();
    if (!view || !(micFocus || spotFocus)) return;
    if (to === 'play') toPlay(row, 1);
    if (to === 'mic') try { if (micButton) micButton.focus(); } catch (e) { log('lyrics button:', e.message); }
  }
  /* Circle in the lyrics: one step back, so they close and the player stays. A moment later, so that the place with the
     focus is still there while the PS5 deals with this press. */
  function backInLyrics() {
    if (!picking.on) return false;
    var me = picking;
    setTimeout(function () {
      if (picking !== me) return;
      pickSound('psfx_cancel');
      leaveLyrics('mic');
      lyricsOpen = false;
      note('Circle: lyrics off');
      drawLyrics();
    }, 30);
    return true;
  }
  function pickStep(by, again) {
    var l = lyrics[playing], to = shownLine() + by;
    pickAgain();
    if (!l || to < 0 || to >= l.lines.length || (!l.synced && to > lastTop(l))) {
      if (l && !l.synced && !(again && picking.ended)) makeWave(by);
      picking.ended = true;
      return pickSound('psfx_cannot_move_focus');
    }
    picking.ended = false;
    picking.at = to;
    pickSound('psfx_focus_move');
    showPick();
  }
  /* The song goes on from the line, and the focus goes to the play button. If it went there while X is still down, letting
     go could pause the song. In case the PS5 does not tell, it goes there after a moment. */
  function pickPress() {
    var l = lyrics[playing], me = picking, at = Math.max(0, shownLine()), x = l && l.lines[at];
    if (onlyMoves()) return pickAgain();
    if (!x || me.pressed) return;
    note('PRESS line', at, 'at', x.at);
    me.pressed = true;
    goToTime(x.at).catch(function (e) { log('lyrics, jump:', e.message); });
    setTimeout(function () { pickRelease(me); }, 400);
  }
  function pickRelease(me) { if (picking === me && me.pressed) leaveLyrics('play'); }
  function isRepeat(e) { return !!e && (e.repeat || e.keyEventType === 'Repeat'); }
  /* The place on top of the button. It takes the focus only while a line is picked, and until the focus is gone from it.
     The answer true means "done here", but it does not keep the focus in place: the PS5 still went down to Next up (117 on
     13.60). `canMove...` does that, and Sony uses both together. Keys without a handler go on to Sony's player. */
  function pickPlace() {
    var keys = {};
    function key(name, run) { keys['on' + name + 'KeyDown'] = function (e) { try { if (picking.on) run(e); } catch (x) { log('lyrics, key:', x.message); } return true; }; }
    key('Up', function (e) { pickStep(-1, isRepeat(e)); });
    key('Down', function (e) { pickStep(1, isRepeat(e)); });
    key('Right', function () {});
    key('Enter', function (e) { if (!isRepeat(e)) pickPress(); });
    keys.onEnterKeyUp = function () { var me = picking; if (me.pressed) setTimeout(function () { pickRelease(me); }, 30); return true; };
    key('Left', function (e) { var me = picking; if (!isRepeat(e)) setTimeout(function () { if (picking === me) { pickSound('psfx_focus_move'); leaveLyrics('mic'); } }, 30); });
    return element(NativeLib.View, Object.assign(keys, {
      key: 'spot', testID: 'spcard-lyrics-spot', ref: function (x) { pickSpot = x; }, focusable: picking.on || spotFocus, accessibilityLabel: 'Lyrics',
      focusCustomSettings: { canMoveUp: false, canMoveDown: false, canMoveLeft: false, canMoveRight: false, focusStyle: 'none' },
      style: { position: 'absolute', left: 0, top: 0, width: 72, height: 72 },
      onFocus: function () { spotFocus = true; picking.reached = picking.on; },
      /* Not by us: Sony gave the focus to something else, as when a message comes up. */
      onBlur: function () { var me = picking; spotFocus = false; setTimeout(function () { if (picking === me && !spotFocus) leaveLyrics(''); drawLyrics(); }, 150); }
    }));
  }

  function drawLyrics() {
    if (picking.on && (picking.song !== playing || !canPick())) return leaveLyrics('play'); /* Draws, too. */
    if (micFocus && !micNow()) { micFocus = false; toTop(); } /* The button goes away, so the focus leaves it first. */
    parts.slice().forEach(function (p) {
      var live = p.props.live;
      try { if ((live === panelNow || live === micLive) && p.shown !== live()) p.forceUpdate(); } catch (e) { log('lyrics:', e.message); }
    });
    try { moveCard(); } catch (e) { log('lyrics, card:', e.message); }
    if (lyricsOpen && view && !stepTimer) stepLyrics();
  }
  function stepLyrics() {
    stepTimer = null;
    if (!lyricsOpen) return;
    if (view) followTime();
    if (!view) return drawLyrics(); /* The player was closed, and the panel goes with it. */
    var l = lyrics[playing], next = l && l.synced && clock.runs && l.lines[lineNow() + 1], wait = 0.15 * S.second;
    if (next) wait = Math.max(10, Math.min(wait, next.at - EARLY - songTime() + 5));
    stepTimer = setTimeout(stepLyrics, wait);
    try { scrollLyrics(); drawLyrics(); } catch (e) { log('lyrics:', e.message); }
  }
  function topOf(l, n) { return l.tops[n] !== undefined ? l.tops[n] : n * (LINE + LINE_GAP); }
  /* How far the lines can go up, and the first line that is at the top then. */
  function endOf(l) { return Math.max(0, topOf(l, l.lines.length) + LINE - linesHeight(l)); }
  function lastTop(l) { var n = 0, end = endOf(l); while (n < l.lines.length && topOf(l, n) < end) n++; return n; }
  /* Lyrics without times glide along with the song, plus what the user moved them (`byHand`). The console does that by
     itself. It is planned for `GLIDE` at a time and only planned anew when the song is really somewhere else, more than
     `OFF` away. They only stand on whole pixels: the user saw the letters flicker (120 on 13.60), most likely because they
     were drawn between two pixels all the time. Going on line by line instead looked odd to them (122). */
  var GLIDE = 20000, OFF = 60;
  function songTop(end) { var length = path(view, 'props.global.durationMs'); return length > 1000 ? Math.min(1, songTime() / length) * end : 0; }
  function glide(l, end, fresh) {
    var A = NativeLib.Animated, now = Date.now(), length = path(view, 'props.global.durationMs'), d = fresh ? null : scroll.drift;
    function inside(x) { return Math.max(0, Math.min(end, x)); }
    var at = inside(songTop(end) + (l.byHand || 0)), is = d ? inside(d.from + (now - d.at) * d.rate) : at, far = !fresh && (!d || Math.abs(at - is) > OFF);
    if (d && !far && d.runs === clock.runs && Math.abs(d.end - end) < 2 && now < d.until) return;
    var from = far ? at : is, rate = clock.runs && length > 1000 ? end / length : 0, start = Math.round(from);
    function go(ms) {
      var way = Math.round(inside(from + rate * ms)) - start;
      return A.timing(scroll.y, { toValue: -(start + way), duration: ms, easing: function (t) { return way ? (Math.round(inside(from + rate * ms * t)) - start) / way : t; }, useNativeDriver: true });
    }
    scroll.y.stopAnimation();
    if (!far) scroll.y.setValue(-start);
    scroll.drift = { from: from, at: now + (far ? 350 : 0), rate: rate, runs: clock.runs, end: end, until: clock.runs ? now + GLIDE - 500 : Infinity };
    var there = far && A.timing(scroll.y, { toValue: -start, duration: 350, useNativeDriver: true });
    if (there) A.sequence([there].concat(rate ? go(GLIDE - 350) : [])).start();
    else if (rate) go(GLIDE).start();
  }
  /* The line nearest to the top, to go on from there by hand. */
  function topLine(l) {
    var end = endOf(l), last = lastTop(l), at = Math.max(0, Math.min(end, songTop(end) + (l.byHand || 0))), n = 0;
    while (n < last && Math.abs(Math.min(end, topOf(l, n + 1)) - at) <= Math.abs(topOf(l, n) - at)) n++;
    return n;
  }
  /* No further: a small wave runs through the lines, away from that end. `wave` goes from 0 to 1 at the last line and to
     -1 at the first, and each line has its own share of it, later and smaller the further away it is. Once for a held
     button. */
  var WAVE = 7, WAVE_HIGH = 9, wave = null;
  function waveOf(l, n) {
    var x = [], y = [];
    if (!wave) wave = new NativeLib.Animated.Value(0);
    function bump(away, sign) {
      var i, t;
      if (away >= WAVE) return;
      for (i = 0; i <= 8; i++) {
        t = sign < 0 ? 8 - i : i;
        x.push(sign * (0.02 + away * 0.08 + t * 0.06));
        y.push(-sign * WAVE_HIGH * (1 - away / WAVE) * (1 - Math.cos(t * Math.PI / 4)) / 2);
      }
    }
    bump(n, -1);
    bump(l.lines.length - n, 1);
    return x.length ? wave.interpolate({ inputRange: x, outputRange: y, extrapolate: 'clamp' }) : 0;
  }
  function makeWave(by) {
    if (!wave) return;
    wave.stopAnimation();
    wave.setValue(0);
    NativeLib.Animated.timing(wave, { toValue: by, duration: 900, easing: function (t) { return t; }, useNativeDriver: true }).start();
  }
  /* The line that is sung stays in the upper part of the panel. */
  function scrollLyrics() {
    var l = lyrics[playing], to = 0;
    if (!scroll.y || !l || l.state !== 'ready') return;
    var fresh = scroll.song !== playing || scroll.view !== view, end = endOf(l), hand = picking.on && picking.song === playing;
    if (!l.synced) {
      if (l.tops[l.lines.length] === undefined) return;
      if (fresh && !hand) l.byHand = 0;
      if (!hand) {
        scroll.song = playing;
        scroll.view = view;
        scroll.to = -1;
        return glide(l, end, fresh);
      }
      scroll.drift = null;
      to = Math.min(end, topOf(l, picking.at));
    } else to = Math.min(end, Math.max(0, topOf(l, Math.max(0, shownLine())) - PANEL.above));
    if (!fresh && Math.abs(to - scroll.to) < 1) return;
    scroll.song = playing;
    scroll.view = view;
    scroll.to = to;
    scroll.y.stopAnimation();
    if (fresh) return scroll.y.setValue(-to);
    NativeLib.Animated.timing(scroll.y, { toValue: -to, duration: 350, useNativeDriver: true }).start();
  }

  function pressLyrics() {
    if (picking.on) return pickPress(); /* The focus is still on the button. */
    lyricsOpen = !lyricsOpen;
    scroll.song = '';
    note('PRESS lyrics', lyricsOpen ? 'on' : 'off');
    askLyrics();
  }
  /* A copy of Sony's "..." button, in the free place to the right of it. */
  function lyricsButton(more, controls) {
    var now = micNow();
    if (!now) return null;
    var place = { testID: 'spcard-lyrics-place', style: { position: 'absolute', left: 829.6, top: 0, width: 72, height: 72 } };
    if (canPick()) place.onRightKeyDown = function (e) { if (!isRepeat(e)) enterLyrics(controls); return true; };
    return element(NativeLib.View, place, [ReactLib.createElement(more.type, Object.assign({}, more.props, {
      key: 'button', ref: function (x) { micButton = x; }, testID: 'spcard-lyrics-button', icon: 'singstar_mic', iconFilterColor: now === 'hide' ? GREEN : undefined, invertedIconFilterColor: now === 'hide' ? '#12833a' : undefined, disabled: false, focusable: true, accessibilityLabel: now === 'hide' ? 'Hide lyrics' : 'Show lyrics',
      onPress: pressLyrics, onFocus: function () { micFocus = true; }, onBlur: function () { micFocus = false; }
    })), pickPlace()]);
  }
  /* An error while something is drawn would take Sony's whole card down, with its button in the Control Center. Around
     the panel it only closes the panel. */
  var Safe = null;
  function safely(inside) {
    if (!Safe) {
      Safe = function (props) { var me = ReactLib.Component.call(this, props) || this; me.state = { failed: false }; return me; };
      Safe.prototype = Object.create(ReactLib.Component.prototype);
      Safe.prototype.constructor = Safe;
      Safe.getDerivedStateFromError = function () { return { failed: true }; };
      Safe.prototype.componentDidCatch = function (e) { log('lyrics panel:', e && e.message); lyricsOpen = false; drawLyrics(); };
      Safe.prototype.render = function () { return this.state.failed ? null : this.props.children; };
    }
    return element(Safe, {}, inside);
  }
  function drawPanel() {
    try { return lyricsPanel(); } catch (e) { log('lyrics panel:', e.message); return null; }
  }
  function lyricsPanel() {
    if (!panelNow()) return null;
    var l = lyrics[playing] || { state: 'loading' }, A = NativeLib.Animated, inside;
    if (!scroll.y) scroll.y = new A.Value(0);
    /* Sony's Text throws at any size that is not one of its own, and that takes the whole card down. */
    var sizes = NativeLib.FontSizePS;
    function text(key, words, more) { return element(NativeLib.Text, { key: key, style: Object.assign({ fontSize: sizes.SizeLarge, fontWeight: 'bold', marginBottom: LINE_GAP, color: '#ffffff' }, more) }, words); }
    if (l.state !== 'ready') inside = text('none', l.state === 'loading' ? '' : l.state === 'failed' ? 'Could not load the lyrics.' : uriType(playing) === 'episode' ? 'This is a podcast. Lyrics are not supported.' : 'No lyrics for this song.', { opacity: 0.6 });
    else {
      var now = lineNow(), picked = picking.on && l.synced ? Math.max(0, shownLine()) : -1;
      /* React leaves a line alone when it gets the same element again. */
      var row = function (n, look, draw) {
        var on = n === picked, key = n + ' ' + look + (on ? ' picked ' : ' ') + [l.tops[n], l.highs[n]];
        return l.drawn[key] || (l.drawn[key] = element(A.View, { key: 'l' + n, style: Object.assign({ marginBottom: LINE_GAP, opacity: fadeOf(l, n) }, !l.synced && { transform: [{ translateY: waveOf(l, n) }] }), onLayout: function (e) {
          var at = e.nativeEvent.layout;
          if (l.tops[n] === at.y && l.highs[n] === at.height) return;
          l.tops[n] = at.y; l.highs[n] = at.height; l.sized++;
        } }, on ? [element(NativeLib.View, { key: 'mark', testID: 'spcard-lyrics-mark', style: { position: 'absolute', left: -16, right: -16, top: -7, bottom: -7, borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.18)' } }), draw()] : draw()));
      };
      inside = l.lines.map(function (x, n) {
        var look = !l.synced ? 0.9 : n === now || n === picked ? 1 : 0.4;
        if (!l.synced || x.text !== '\u266a') return row(n, look, function () { return text('text', x.text, { opacity: look, marginBottom: 0 }); });
        var lit = n === now ? notesNow() : 0;
        return row(n, 'notes ' + lit, function () {
          return element(NativeLib.View, { testID: 'spcard-melody', style: { flexDirection: 'row' } }, [1, 2, 3].map(function (k) { return text('n' + k, '\u266a', { marginRight: 14, marginBottom: 0, opacity: k <= lit ? 1 : 0.4 }); }));
        });
      });
      inside.push(row(l.lines.length, 'by', function () { return text('text', l.by ? 'Lyrics: ' + l.by : '', { fontSize: sizes.SizeXSmall, fontWeight: 'normal', opacity: 0.4, marginBottom: 0 }); }));
      inside = element(A.View, { key: playing, style: { transform: [{ translateY: scroll.y }] } }, inside);
    }
    var unsynced = l.state === 'ready' && !l.synced ? element(NativeLib.View, { key: 'unsynced', testID: 'spcard-lyrics-unsynced', style: { position: 'absolute', left: PANEL.edge, bottom: 24, width: PANEL.width - 2 * PANEL.edge } },
      text('unsynced', picking.on ? 'Not synced, move them with up and down' : 'Lyrics available, but not synced', { fontSize: sizes.SizeXSmall, fontWeight: 'normal', opacity: 0.6, marginBottom: 0 })) : null;
    return safely(element(NativeLib.View, { testID: 'spcard-lyrics', lightMat: 'auto', style: { position: 'absolute', left: PANEL.left, bottom: PANEL.bottom, width: PANEL.width, height: PANEL.height, borderRadius: 16, backgroundColor: 'rgba(8, 10, 15, 1.0)' } },
      [element(NativeLib.View, { key: 'lines', style: { position: 'absolute', left: PANEL.edge, top: PANEL.edge, width: PANEL.width - 2 * PANEL.edge, height: linesHeight(l) } }, inside), unsynced]));
  }
  function moveBy() { return panelNow() ? Math.max(0, cardMove.left - CARD_ROOM) : 0; }
  /* Sony's card, moved to the left by `cardMove.by`. It is there at once, so that the focus finds everything in its place;
     that it glides is only drawn, inside of it. */
  function placeCard(card) {
    var flat = NativeLib.StyleSheet.flatten, left = (flat(card.props.style) || {}).left, inside = card.props.children, look;
    cardMove.left = left >= 0 ? left : CARD_ROOM;
    cardMove.by = moveBy();
    PANEL.left = cardMove.left - cardMove.by + CARD + CARD_GAP;
    if (!cardMove.x) cardMove.x = new NativeLib.Animated.Value(0);
    look = inside && inside.props && flat(inside.props.style);
    if (look && Array.isArray(look.transform)) inside = withProps(inside, { style: Object.assign({}, look, { transform: look.transform.concat({ translateX: cardMove.x }) }) });
    return withProps(card, { style: [card.props.style, { left: cardMove.left - cardMove.by }], children: inside });
  }
  function moveCard() {
    var from = cardMove.by, to = moveBy();
    if (!cardMove.draw || !cardMove.x || from === to) return;
    note('lyrics: the card moves from', cardMove.left - from, 'to', cardMove.left - to);
    cardMove.x.stopAnimation();
    cardMove.x.setValue(to - from);
    cardMove.draw(function (n) { return n + 1; });
    NativeLib.Animated.timing(cardMove.x, { toValue: 0, duration: 250, useNativeDriver: true }).start();
  }
  /* The player's screen is cut off at the edge of the card (tried on 13.60). The card itself is a popup on a layer as big
     as the screen, and there the panel stands next to it. */
  function addPanelLayer(x) {
    var memo = x && x.PopupBaseMat && x.default, real = memo && memo.type;
    if (typeof real !== 'function' || real.__spcard) return;
    function popupWithPanel(props) {
      var again = ReactLib.useState(0)[1], r = real.apply(this, arguments);
      if (!props || props.menuWidth !== CARD) return r;
      if (!props.showPopup) { if (cardMove.draw === again) cardMove.draw = null; return r; }
      try {
        return change(r, /^fc-popup$/, function (card) {
          if (cardMove.draw !== again) { cardMove.draw = again; cardMove.by = 0; }
          return [placeCard(card), part(drawPanel, undefined, 0, null, panelNow)];
        });
      } catch (e) { log('lyrics:', e.message); return r; }
    }
    popupWithPanel.__spcard = true;
    memo.type = popupWithPanel;
    panelLayer = memo.type === popupWithPanel;
    log('place for the lyrics', panelLayer ? 'found' : 'cannot be used');
  }
  function lyricsTime(v) {
    var g = v.props && v.props.global;
    if (g && forSpotify(v) && (!g.srcUri || g.srcUri === playing)) pageTime(v, g.progressMs, !!g.isPlaying);
  }

  function addPlus(Player, sure) {
    var proto = Player && Player.prototype, real = proto && proto.render;
    if (typeof real === 'function' && typeof proto.createContextMenuItems === 'function') findPlayer(proto);
    if (typeof real !== 'function' || (!sure && typeof proto.renderCoverArt !== 'function') || real.__spcard) return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      try { change(r, /^playback-controls$/, function (c) { hookControls(c.type && c.type.prototype); return c; }); } catch (e) { log('playlist button:', e.message); }
      try { change(r, /^track-line$/, function (line) { hookBox(line.type && line.type.prototype); return line; }); } catch (e) { log('smart shuffle:', e.message); } /* 9.60, see hookBox */
      return r;
    };
    proto.render.__spcard = true;
  }
  /* On 9.60 the player has nothing but a render function to know it by. The part around it gives it a name. Only looked
     for until its buttons are found, on 13.60 as well. */
  var controlsFound = false;
  function findPlayer(proto) {
    var real = proto.render;
    if (real.__spcard || typeof proto.updateTracklistModel === 'function' || typeof proto.updatePlaylistModel === 'function') return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      if (!controlsFound) try { change(r, /^full-player$/, function (x) { addPlus(x.type, true); return x; }); } catch (e) { log('playlist button:', e.message); }
      return r;
    };
    proto.render.__spcard = true;
  }
  function hookControls(proto) {
    var real = proto && proto.render;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      if (!this.props || this.props.serviceType !== SPOTIFY_SERVICE) return r;
      var me = this;
      return change(r, /^playback-controls-volume-slider$/, function (row) {
        var all = [].concat(row.props.children), more = all.filter(function (x) { return x && x.props && x.props.testID === 'more-options-button'; })[0];
        return more ? withProps(row, { children: all.concat(part(function () { return lyricsButton(more, me); }, undefined, 0, null, micLive), part(function () { return plusButton(more); }, undefined, 0, null, plusNow)) }) : row;
      });
    };
    proto.render.__spcard = true;
    controlsFound = true;
    log('playlist button added to the player');
  }

  /* The small player of the Control Center runs apart from the music page, without a list that is kept up to date.
     So it asks for itself whether smart shuffle is on: when it comes up, with each song and when its menu opens. */
  var drawnAt = 0, stateAsked = 0;
  function askSmall() {
    if (menu || !session || Date.now() - stateAsked < 1.5 * S.second) return;
    stateAsked = Date.now();
    Promise.all([player(), playerState()]).then(function (r) {
      if (r[0] && r[0].srcUri) playing = r[0].srcUri;
      showSmart(true);
    }).catch(function (e) { log('small player:', e.message); });
  }

  /* The small icons under the cover. */
  function addSmartIcon(x) {
    var real = x && x.PlaybackState;
    if (typeof real !== 'function' || real.__spcard) return;
    x.PlaybackState = function (props) {
      var r = real.apply(this, arguments);
      if (!props || props.serviceType !== SPOTIFY_SERVICE) return r;
      if (Date.now() - drawnAt > 3 * S.second) askSmall();
      drawnAt = Date.now();
      return change(r, /^playback-state-shuffle-on$/, function (icon) {
        return part(function () { return smart.on ? withProps(icon, { style: [].concat(icon.props.style, { tintColor: GREEN }) }) : icon; }, undefined, 0, null, smartNow);
      });
    };
    x.PlaybackState.__spcard = true;
    if (x.PlaybackState !== real) log('smart shuffle icon added');
  }

  /* The mark in front of the artist, for a row that was given `spcardPick`. */
  function markTile(Tile) {
    var proto = Tile && Tile.prototype, real = proto && proto.render;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      if (!this.props || !this.props.spcardPick) return r;
      return change(r, /-secondary-text$/, function (text) { return withMark(text); });
    };
    proto.render.__spcard = true;
  }

  /* The same for the song that is playing, beside its cover. */
  function addPlayingMark(Player) {
    var proto = Player && Player.prototype, real = proto && proto.renderCoverArt;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.renderCoverArt = function () {
      var r = real.apply(this, arguments);
      try { change(r, /^track-box$/, function (box) { hookBox(box.type && box.type.prototype); return box; }); } catch (e) { log('smart shuffle:', e.message); }
      return r;
    };
    proto.renderCoverArt.__spcard = true;
  }
  /* And in the small player, in front of the title: there the artist is in the same line. */
  function addSmallMark(Player) {
    var proto = Player && Player.prototype, real = proto && proto.render;
    if (typeof real !== 'function' || typeof proto.buildMetaStrings !== 'function' || real.__spcard) return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      if (!this.props || this.props.serviceType !== SPOTIFY_SERVICE) return r;
      try {
        return change(r, /^ac-media-name$/, function (text) {
          return part(function () {
            if (!playsPick()) return text;
            var st = NativeLib.StyleSheet.flatten(text.props.style) || {}, room = (st.maxWidth || 480) - 32;
            var line = withMark(withProps(text, { style: [].concat(text.props.style, { left: 0, maxWidth: room }) }));
            return withProps(line, { style: [].concat(line.props.style, { left: st.left || 0 }) });
          }, undefined, 0, null, playsPick);
        });
      } catch (e) { log('small player:', e.message); return r; }
    };
    proto.render.__spcard = true;
    if (proto.render !== real) log('small player found');
  }
  /* On 13.60 the artist has lines of its own. On 9.60 title and artist are one line, so the mark stands in front of
     the title, and the text gets that much less room: behind it comes Sony's sign for explicit songs. */
  function hookBox(proto) {
    var real = proto && proto.render;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.render = function () {
      var r = real.apply(this, arguments);
      if (!this.props || this.props.serviceType !== SPOTIFY_SERVICE) return r;
      return change(r, /^(trackbox-secondary-text|trackline-text)$/, function (text) {
        return part(function () {
          if (!playsPick()) return text;
          var short = text;
          if (text.props.testID === 'trackline-text') {
            var flat = NativeLib.StyleSheet.flatten, room = (flat(text.props.style) || {}).maxWidth || (flat(r.props.style) || {}).width;
            if (room > 32) short = withProps(text, { style: [].concat(text.props.style, { maxWidth: room - 32 }) });
          }
          return withMark(short, 7); /* A line is 38 high, the mark 24. */
        }, undefined, 0, null, playsPick);
      });
    };
    proto.render.__spcard = true;
    log('smart shuffle mark added to the player');
  }

  /* The player's Options menu is not exported, only a function that draws it. The first drawing shows it.
     In the small player the names of its entries start with "ac-". */
  function addSmartEntry(x) {
    var made = x && x.default, real = made && typeof made === 'object' && made.$$typeof && made.render;
    if (typeof real !== 'function') return;
    made.render = function () {
      var r = real.apply(this, arguments);
      made.render = real;
      try { hookPopup(r && r.type && r.type.prototype); } catch (e) { log('smart shuffle:', e.message); }
      return r;
    };
  }
  function hookPopup(proto) {
    var build = proto && proto.buildMenuItems, gone = proto && proto.componentWillUnmount;
    if (typeof build !== 'function' || build.__spcard) return;
    proto.buildMenuItems = function () {
      var items = build.apply(this, arguments), p = this.props || {};
      if (p.serviceType !== SPOTIFY_SERVICE) return items;
      if (popup !== this) askSmall();
      popup = this;
      try { return change(items, /^(ac-)?playback-options-popup-shuffle-item$/, function (x) { return smart.on || smart.can ? smartChoice(x, p, items) : plainChoice(x); }); } catch (e) { log('smart shuffle:', e.message); return items; }
    };
    proto.buildMenuItems.__spcard = true;
    proto.componentWillUnmount = function () { if (popup === this) popup = null; if (gone) return gone.apply(this, arguments); };
    log('smart shuffle added to the player\'s menu');
  }
  function plainChoice(x) {
    var choose = x.props.onValueChange;
    return withProps(x, { onValueChange: function (v) { var r = choose.apply(this, arguments); if (v !== x.props.value) newOrder(v === 'shuffle_on', false); return r; } });
  }
  function smartChoice(x, p, items) {
    var two = x.props.children, choose = x.props.onValueChange, on = smart.on && (!!p.shuffleMode || Date.now() < smart.until), more = {};
    var third = withProps(two[1], { label: S.smartTitle || 'Smart shuffle', value: 'shuffle_smart', testID: 'playback-options-popup-shuffle-item-smart' });
    /* The longer words of "Repeat" have a wider menu. */
    items.forEach(function (i) { if (i && i.props && /^(ac-)?playback-options-popup-repeat-item$/.test(i.props.testID || '')) more.menuStyle = i.props.menuStyle; });
    return withProps(x, Object.assign(more, { children: two.concat(third), value: on ? 'shuffle_smart' : x.props.value, onValueChange: function (v) {
      if (v === 'shuffle_smart') { if (!on) setSmart(true, true); return; }
      if (on && v === 'shuffle_on') { setSmart(false, true); return; }
      choose.apply(this, arguments);
      if (on) setSmart(false, false); else if (v !== x.props.value) newOrder(v === 'shuffle_on', false);
    } }));
  }

  function jumpTo(uri) {
    note('PRESS song in Next up:', titleOf(uri));
    return command({ endpoint: 'skip_next', track: { uri: uri } }).then(player).then(function (i) {
      if (!i) throw new Error('player is not running');
      log('jumped to a later song');
      return i;
    });
  }

  /* ---- Moving and removing the next songs ----
     Spotify takes the whole list of what comes next in its new form. A song can be in it more than
     once, so it is named by its address and its number among its equals: {uri, nth, name}. */
  var moving = null;

  function nameAt(rows, at) {
    var nth = 0;
    for (var n = 0; n < at; n++) if (rows[n].uri === rows[at].uri) nth++;
    return { uri: rows[at].uri, nth: nth, name: rows[at].name };
  }
  function nameRow(row) {
    for (var n = 0; own && n < own.rows.length; n++) if (own.rows[n].context === row.context) return nameAt(own.rows, n);
    return null;
  }
  function indexOfSong(list, song) {
    var nth = song.nth;
    for (var n = 0; n < list.length; n++) if (list[n].uri === song.uri && path(list[n], 'metadata.hidden') !== 'true' && nth-- === 0) return n;
    return -1;
  }

  function removeNext(song) {
    var at = own ? indexOfSong(own.rows, song) : -1, was = own, list = coming.slice();
    if (at < 0) return;
    list.splice(at, 1);
    if (at >= list.length) toTop();
    queuedAt = 0;
    sortQueued(list);
    if (list.length) showList(was.uri, list, was.single); else { own = null; redraw(); }
    sendChange(song, null);
  }

  /* Takes out all songs that were queued, here or on another device. What the playlist goes on with stays.
     `song`: the row whose menu it was. */
  function queuedUris(p) { return ((p && p.next_tracks) || []).filter(function (t) { return t.provider === 'queue'; }).map(function (t) { return t.uri; }); }
  function clearQueue(song) {
    note('PRESS clear queue');
    var v = view, was = own, gone = queuedUris(lastState), at = own ? indexOfSong(own.rows, song) : -1;
    /* Queued songs come first, so of two equal songs the first one is the queued one. */
    var list = coming.filter(function (x) { var n = gone.indexOf(x.uri); if (n >= 0) gone.splice(n, 1); return n < 0; });
    loads++; /* An answer that is still on its way is older than this change. */
    clearTimeout(refreshTimer);
    refreshTimer = null;
    queued = [];
    queuedAt = 0;
    if (at >= list.length) toTop();
    if (was && list.length) showList(was.uri, list, was.single); else { own = null; redraw(); }
    return changeQueue(function (p) {
      var all = p.next_tracks || [], next = all.filter(function (t) { return t.provider !== 'queue'; });
      return next.length < all.length ? next : null;
    }).then(function () { log('queue cleared'); if (view && view === v) refreshNext(1200, true); },
      function (e) { log('clear queue:', e.message); tell('Could not clear the queue.'); if (view && view === v) refreshNext(0); });
  }

  /* After a single the queued songs are kept here too, in the order of the list. */
  function sortQueued(list) {
    var rest = queued.slice();
    queued = list.map(function (x) { for (var n = 0; n < rest.length; n++) if (rest[n].uri === x.uri) return rest.splice(n, 1)[0]; return null; }).filter(Boolean);
  }

  /* The song takes the place of `target`, or leaves the list without one. */
  function sendChange(song, target) {
    note('PRESS', target ? 'moved' : 'removed', 'in Next up:', titleOf(song.uri));
    var v = view;
    loads++; /* An answer that is still on its way is older than this change. */
    clearTimeout(refreshTimer);
    refreshTimer = null;
    return changeQueue(function (p) {
      var next = (p.next_tracks || []).slice(), a = indexOfSong(next, song), b = target ? indexOfSong(next, target) : -1;
      if (a < 0 || (target && b < 0)) throw new Error('the list has changed');
      var t = next[a], place = next[b];
      next.splice(a, 1);
      /* Among queued songs it has to be a queued song itself, those play first. */
      if (place && place.provider === 'queue' && t.provider !== 'queue') t = { uri: t.uri, provider: 'queue', metadata: Object.assign({}, t.metadata, { is_queued: 'true' }) };
      if (target) next.splice(b, 0, t);
      return next;
    }).then(function () { log(target ? 'moved in the queue' : 'removed from the queue'); if (view && view === v) refreshNext(1200, true); },
      function (e) { log('queue change:', e.message); tell('Could not change the queue.'); if (view && view === v) refreshNext(0); });
  }

  /* While a song is being moved it goes along with the focus, and the rows around it make room.
     Spotify only hears about it at the end. `was` and `rows`: the lists before, `from` and `at`: its old and new row.
     Sony's list blanks and fades in every row it gets anew, so it is left alone: the rows it has draw other songs. */
  function startMoving(song) {
    var from = own ? indexOfSong(own.rows, song) : -1;
    if (from < 0 || waiting) return;
    moving = { name: song.name, was: coming, rows: own.rows, from: from, at: from, grabbed: Date.now() };
    placeRows(from, true);
  }
  /* When the Options menu closes, the focus can come back to another row than the one it left. The song
     does not go there; the focus is put back on it. */
  function settling(list, at) {
    if (!moving.grabbed) return false;
    var late = Date.now() - moving.grabbed > 600;
    if (late || at === moving.at) { moving.grabbed = 0; return false; }
    log('moving: focus came back to row', at, 'instead of', moving.at);
    focusBack(list, at, moving.at);
    return true;
  }
  function focusBack(list, at, to) {
    if (list.listView && list.listView.setFocusIndex) list.listView.setFocusIndex({ itemIndex: to, sectionIndex: 0, animated: false, forceSetFocus: true });
  }
  /* The same when the menu is closed without moving anything. The focus goes to a row further up, just before or
     just after the list hears that the menu closed. So the row is remembered when the menu opens. Once the
     focus is back there, or anywhere else, it is left alone. */
  function menuOpened(list) { list.__menu = { row: list.focusedIndex, closed: 0 }; }
  function menuClosed(list) {
    var m = list.__menu;
    if (!m) return;
    m.closed = Date.now();
    if (moving) m.row = moving.at;
    if (list.focusedIndex < m.row) menuFocus(list, m, list.focusedIndex);
  }
  function menuMoved(list, at) {
    var m = list.__menu;
    if (!m || !m.closed || moving) return;
    if (Date.now() - m.closed < 600 && !m.wrong && at < m.row) menuFocus(list, m, at); else list.__menu = null;
  }
  function menuFocus(list, m, at) {
    if (own && m.row >= own.rows.length) { list.__menu = null; return; }
    m.wrong = true;
    log('the menu closed: focus on row', at, 'instead of', m.row);
    focusBack(list, at, m.row);
    [120, 350].forEach(function (ms) {
      setTimeout(function () { if (list.__menu === m && list.focusedIndex === at) { log('still on row', at, 'after', ms, 'ms'); focusBack(list, at, m.row); } }, ms);
    });
  }
  function moveTo(at) {
    if (!moving || !own || !(at >= 0) || at >= own.rows.length || at === moving.at) return;
    moving.at = at;
    if (!moving.free) return placeRows(at, true);
    letGo();
    /* The first step is drawn at once, those that come in before the next frame as one. */
    var m = moving;
    if (m.drawing) { m.behind = true; return; }
    m.behind = false;
    m.drawing = setTimeout(function () { m.drawing = null; if (m.behind && moving === m && own) { m.behind = false; placeRows(m.at, true); } }, 0);
    placeRows(at, true);
  }
  function placeRows(at, held) {
    function moved(list) { list = list.slice(); list.splice(at, 0, list.splice(m.from, 1)[0]); return list; }
    var m = moving, before = own.rows.map(function (x) { return x.context; });
    coming = moved(m.was);
    own.rows = moved(m.rows);
    if (held) own.rows[at] = Object.assign({}, own.rows[at], { artist: S.movingText || 'Up or down to move, X to place, O to cancel' });
    else moving = null;
    drawParts(before);
  }
  function endMoving(keep) {
    var m = moving;
    if (!m || !own) { moving = null; return; }
    keep = keep && m.at !== m.from;
    placeRows(keep ? m.at : m.from, false);
    if (!keep) return refreshNext(0);
    if (own.single) sortQueued(coming);
    sendChange(nameAt(m.rows, m.from), nameAt(m.rows, m.at));
  }

  /* What a piece looks like now. Only pieces where this changed are drawn again: with about 80 songs, drawing
     them all at every step of a held D-pad was too slow, and the song stayed behind the focus. */
  function titleNow() { return moving ? moving.name : ''; }
  function rowNow(p) { return own ? own.rows[p.props.at] : undefined; }
  function keysNow(p) { return !!moving && !moving.free && moving.at === p.props.at; }

  /* A piece of the list that can be drawn again without the list knowing. */
  var parts = [], Part = null;
  function part(draw, at, height, list, live) {
    if (!Part) {
      Part = function (props) { return ReactLib.Component.call(this, props) || this; };
      Part.prototype = Object.create(ReactLib.Component.prototype);
      Part.prototype.constructor = Part;
      Part.prototype.componentDidMount = function () { parts.push(this); };
      Part.prototype.componentWillUnmount = function () { var n = parts.indexOf(this); if (n >= 0) parts.splice(n, 1); };
      Part.prototype.render = function () {
        var inside = this.props.draw(), A = this.props.height && NativeLib && NativeLib.Animated;
        this.title = titleNow();
        this.row = rowNow(this);
        this.keys = keysNow(this);
        this.blank = blank;
        if (this.props.live) this.shown = this.props.live();
        this.pick = pickNow(this);
        if (!A) return inside;
        if (!this.y) this.y = new A.Value(0);
        var props = { style: { opacity: blank ? 0 : 1, transform: [{ translateY: this.y }] } };
        var list = this.props.list;
        if (this.keys) {
          props.onUpKeyDown = function (e) { return stepKey(list, -1, e); };
          props.onDownKeyDown = function (e) { return stepKey(list, 1, e); };
        }
        return ReactLib.createElement(A.View, props, inside);
      };
    }
    return ReactLib.createElement(Part, { draw: draw, at: at, height: height, list: list, live: live });
  }
  /* Up and down while a song is being moved. The PS5 does not move the focus of a row that has a key handler
     (tried on 13.60), so this does it, and the song glides along. That looks wrong with a held D-pad: the song
     jumps back and forth. So at the first repeat the handlers go away, and the PS5 moves the focus itself until
     the song has been still for a moment. The answer true means "done here". */
  var SLIDE = 250, STILL = 400;
  function stepKey(list, by, e) {
    if (!moving || !own) return false;
    try {
      var to = moving.at + by;
      moving.grabbed = 0;
      if (to < 0 || to >= own.rows.length) return true;
      if (e && (e.repeat || e.keyEventType === 'Repeat')) { letGo(); return true; }
      moveTo(to);
      list.listView.setFocusIndex({ itemIndex: to, sectionIndex: 0, animated: true, forceSetFocus: true });
    } catch (x) { log('moving:', x.message); }
    return true;
  }
  function letGo() {
    var m = moving;
    m.last = Date.now();
    if (m.free) return;
    m.free = true;
    (function wait(ms) {
      setTimeout(function () {
        var left = m.last + STILL - Date.now();
        if (moving !== m) return;
        if (left > 0) return wait(left);
        m.free = false;
        drawHandlers();
      }, ms);
    })(STILL);
    drawHandlers();
  }
  function drawHandlers() { parts.slice().forEach(function (p) { if (p.y && p.keys !== keysNow(p)) p.forceUpdate(); }); }

  /* `before`: which song each row had. A row slides in from where its song was. `near`: only from the next row,
     and only rows close to the focus. */
  function drawParts(before, near) {
    parts.slice().forEach(function (p) {
      try {
        if (p.y ? p.row === rowNow(p) && p.keys === keysNow(p) && p.blank === blank : p.title === titleNow()) return;
        var at = p.props.at, row = p.y && own.rows[at], was = row ? before.indexOf(row.context) : -1;
        if (p.y && !row) return; /* It is about to go. */
        var slide = was >= 0 && was !== at && !(moving && moving.free);
        if (near && slide) slide = Math.abs(was - at) === 1 && Math.abs(at - ((p.props.list && p.props.list.focusedIndex) || 0)) < 8;
        if (p.y && (slide || p.slid)) { p.y.stopAnimation(); p.y.setValue(slide ? (was - at) * p.props.height : 0); }
        p.slid = slide;
        p.forceUpdate();
        if (slide) NativeLib.Animated.timing(p.y, { toValue: 0, duration: SLIDE, useNativeDriver: true }).start();
      } catch (e) { log('moving:', e.message); }
    });
  }

  function nextItems(row, Button) {
    var song = row && String(row.context).indexOf(MARK + NEXT) >= 0 && own && !moving && own.uri !== DJ ? nameRow(row) : null;
    if (!song) return [];
    var items = [ReactLib.createElement(Button, { label: S.removeTitle || 'Remove from queue', testID: 'tracklist-option-remove-from-queue', onPress: function () { removeNext(song); } })];
    if (own.rows.length > 1) items.unshift(ReactLib.createElement(Button, { label: S.moveTitle || 'Move', testID: 'tracklist-option-move', onPress: function () { startMoving(song); } }));
    /* Only on a queued song. On one that comes from the playlist it looked as if that would go as well. */
    if (path(nextTrack(row), 'provider') === 'queue') items.push(ReactLib.createElement(Button, { label: S.clearTitle || 'Clear queue', testID: 'tracklist-option-clear-queue', onPress: function () { clearQueue(song); } }));
    return items;
  }

  /* The row in focus has a play icon on its cover. While a song is being moved, X places it, so there is none.
     Only the drawing of the row is told that it has no focus. */
  function noPlayIcon(row) {
    var proto = row && row.type && row.type.prototype, tile = proto && proto.getTrackTile;
    if (typeof tile !== 'function' || tile.__spcard) return row;
    proto.getTrackTile = function () {
      var t = tile.apply(this, arguments), more = {};
      if (!t || !t.props) return t;
      if (moving && t.props.hasFocus) more.hasFocus = false;
      if (this.props && this.props.spcardNumber) more.rowIndex = this.props.spcardNumber;
      if (this.props && this.props.spcardPick) { markTile(t.type); more.spcardPick = true; }
      return Object.keys(more).length ? ReactLib.createElement(t.type, Object.assign({}, t.props, more)) : t;
    };
    proto.getTrackTile.__spcard = true;
    return row;
  }

  /* Sony draws the rows of an album without covers and numbers them. The shuffle row is drawn like one of a
     playlist, and the songs keep the numbers they have without it. */
  function albumRows(list) {
    var row = list.renderRow;
    if (typeof row !== 'function' || row.__spcard) return;
    list.renderRow = function (item) {
      var r = row.apply(this, arguments);
      if (!r || !r.props || !item || r.props.subType !== 'albumtrack') return r;
      if (item.id === 'spcard-shuffle') return withProps(r, { subType: 'playlist' });
      var at = String(item.context || '').split(MARK)[1];
      return /^\d+$/.test(at || '') ? withProps(noPlayIcon(r), { spcardNumber: +at + 1 }) : r;
    };
    list.renderRow.__spcard = true;
  }

  /* The list's own handlers, which it looks up at every key press, and how it draws a row. */
  function catchKeys(list) {
    var press = list.onPress, focus = list.onFocusItemChanged, row = list.renderRow, open = list.onOptionsKeyDown, close = list.onCloseOptionMenu;
    if (!list.props || list.props.testID !== 'player-tracklist' || typeof press !== 'function' || typeof focus !== 'function' || press.__spcard) return;
    list.onPress = function () { return moving ? endMoving(true) : press.apply(this, arguments); };
    list.onPress.__spcard = true;
    list.onFocusItemChanged = function (e) {
      var r = focus.apply(this, arguments);
      try { if (e) menuMoved(list, e.itemIndex); if (moving && e && !settling(list, e.itemIndex)) moveTo(e.itemIndex); } catch (x) { log('moving:', x.message); }
      return r;
    };
    if (typeof close === 'function') list.onCloseOptionMenu = function () { var r = close.apply(this, arguments); menuClosed(list); return r; };
    if (typeof open === 'function') list.onOptionsKeyDown = function () { menuOpened(list); return open.apply(this, arguments); };
    if (typeof row === 'function') list.renderRow = function (item, section, n) {
      return part(function () {
        var song = own && own.given[n] === item ? own.rows[n] : item, r = noPlayIcon(row.call(list, song, section, n));
        return r && song && isPick(song.uri) ? withProps(r, { spcardPick: true }) : r;
      }, +n, list.getListRowHeightByContextType('playlist', ''), list);
    };
  }

  /* Home and search describe a song without all its artists or whether it is explicit.
     (The Web API's /tracks/<id> answers 404 with this login.) */
  var asked = {}, SONGS_AT_ONCE = 50;
  function askSongs(uris) {
    return gql(Q_SONGS, { uris: uris }).then(function (d) {
      var list = path(d, 'lookupEntities') || [], got = 0;
      list.forEach(function (e, n) {
        var full = fromEntity(e), uri = full && (uris.indexOf(full.uri) >= 0 ? full.uri : list.length === uris.length ? uris[n] : null);
        if (!uri) return;
        var short = findItem(uri) || {};
        got++;
        remember(Object.assign({}, full, { uri: uri, type: uriType(uri), asked: true, image: full.image || short.image, artists: full.artists.length ? full.artists : short.artists || [] }));
      });
      if (!got) throw new Error('no answer');
    });
  }
  function wholeSong(uri) {
    if (songs[uri]) return Promise.resolve(songs[uri]);
    var short = findItem(uri);
    if (uriType(uri) !== 'episode' && (!short || uriType(uri) !== 'track')) return Promise.resolve(short);
    if (!asked[uri]) asked[uri] = within(askSongs([uri]), 2500, 'song').catch(function (e) { log('song details:', e.message); })
      .then(function () { delete asked[uri]; return songs[uri] || short; });
    return asked[uri];
  }

  /* The player names only the first artist of a song. Sony's page gets the others a moment after the song has changed,
     so they jumped in late. Songs that are likely to come up are therefore looked up beforehand (see fillInfo).
     One that was not known in time (`firstOnly`) keeps the name it came with until it is reported again. */
  var LEARN_NEXT = 10, learnedAt = {}, firstOnly = '';
  function learnSongs(uris) {
    var now = Date.now();
    uris = uris.filter(function (uri, n) { return uriType(uri) === 'track' && !songs[uri] && uris.indexOf(uri) === n && !(now - learnedAt[uri] < 60 * S.second); });
    if (!session || !uris.length) return;
    if (Object.keys(learnedAt).length > 1000) learnedAt = {};
    uris.forEach(function (uri) { learnedAt[uri] = now; });
    within(askSongs(uris), 5000, 'songs that come up').catch(function (e) { log('songs that come up:', e.message); });
  }

  /* Puts the artists under the songs among the tiles, and the show under the episodes. Without an answer they stay as they are. */
  function addArtists(shelves) {
    var tiles = {}, started = Date.now();
    shelves.forEach(function (s) { s.items.forEach(function (i) { if (i.type === 'track' || i.type === 'episode') (tiles[i.uri] = tiles[i.uri] || []).push(i); }); });
    function fill() { Object.keys(tiles).forEach(function (uri) { var song = songs[uri]; if (song) tiles[uri].forEach(function (i) { if (song.artists.length) i.artists = song.artists; i.explicit = song.explicit; }); }); }
    var missing = Object.keys(tiles).filter(function (uri) { return !songs[uri]; }).slice(0, SONGS_AT_ONCE);
    if (!missing.length) { fill(); return Promise.resolve(); }
    return within(askSongs(missing), 2500, 'artists').then(function () { log('artists:', missing.length, 'songs in', Date.now() - started, 'ms'); }, function (e) { log('artists:', e.message); }).then(fill);
  }

  function listDetail(uri, offset, limit, opened) {
    var kind = uriType(uri);
    /* The song being played. A card without name and artists makes Sony's code keep the ones the
       player reported; empty ones would blank them. DJ's voice clips are spotify:media: addresses. */
    if (/^spotify:media:/.test(uri)) kind = 'track';
    if (kind === 'track' || kind === 'episode') {
      return wholeSong(uri).then(function (song) {
        song = song || { uri: uri, type: kind };
        var one = Object.assign(card(song), { partnerName: 'spotify' });
        if (!(song.artists || []).length || (!opened && uri === firstOnly)) delete one.metadata.artists;
        /* Shelves can hold single songs. Sony's card opens those as a list too. */
        if (opened) {
          one.total = one.songCount = 1;
          one.strands = [{ id: 'tracks', name: song.name, partnerName: 'spotify', total: 1, cards: offset ? [] : [card(song, uri)] }];
        }
        return one;
      });
    }
    if (uri === DJ) {
      var dj = findItem(uri) || { uri: uri, name: 'DJ', type: 'playlist', artists: [] }, whole = Object.assign(card(dj), { partnerName: 'spotify' });
      var go = card({ uri: uri, name: S.djTitle || 'Start DJ', type: 'track', image: dj.image, artists: [S.djText || 'Spotify picks the songs'] });
      go.id = 'spcard-dj';
      whole.strands = [{ id: 'tracks', name: dj.name, partnerName: 'spotify', total: 1, cards: offset ? [] : [go] }];
      return Promise.resolve(whole);
    }
    if (offset) {
      offset = Math.max(0, offset - takenFrom(uri));
      loadingMore[uri] = (loadingMore[uri] || 0) + 1;
      /* The card needs a moment to put the songs into its list. */
      var loaded = function () { setTimeout(function () { loadingMore[uri]--; }, 50); };
      return songPage(uri, offset, limit, kind).then(function (r) { loaded(); return r; }, function (e) { loaded(); throw e; });
    }
    return songPage(uri, offset, limit, kind);
  }
  function songPage(uri, offset, limit, kind) {
    return trackPage(uri, offset, limit).then(function (t) {
      /* The card stops loading once it has as many rows as there are songs. With the extra row that
         would leave out a last page of one song, so that song comes along with this page. */
      if (!hasShuffleRow(uri, t.total) || t.total !== offset + limit + 1) return t;
      return trackPage(uri, offset + limit, limit).then(function (last) { return { total: t.total, items: t.items.concat(last.items) }; });
    }).then(function (t) {
      var marked = hasShuffleRow(uri, t.total);
      listTotals[uri] = t.total;
      var order = trackOrder[uri] = trackOrder[uri] || [];
      var item = findItem(uri) || { uri: uri, name: '', type: kind || 'playlist', artists: [] };
      /* Spotify leaves the cover out of an album's songs. They need it once they are queued. */
      t.items.forEach(function (i, n) { if (!i.image && kind === 'album') i.image = item.image; order[offset + n] = i.uri; remember(i); });
      if (!item.image && t.items[0]) item = Object.assign({}, item, { image: t.items[0].image });
      var out = card(item);
      out.total = out.songCount = t.total;
      out.strands = [{ id: 'tracks', name: item.name, partnerName: 'spotify', total: t.total, cards: t.items.map(function (i, n) { return card(i, marked ? uri + MARK + (offset + n) : uri); }) }];
      if (marked && !offset) out.strands[0].cards.unshift(shuffleRow(item, uri));
      out.partnerName = 'spotify';
      return out;
    });
  }

  /* ---- Search: a first row in the menu that opens the PS5's keyboard ---- */

  /* The row is only there when the page could be hooked, so without the hook the menu is as before.
     Its list shows the last results, and before the first search the user's playlists. */
  var SEARCH_ID = 'spcard-search', SEARCH_MAX = 24, searchHook = false, found = null, searches = 0, input = null, NativeLib = null;

  function lastFound() { return found && session && found.user === session.user ? found : null; }

  /* The row is called "Search: text" while its results are there, and from the start of a search. */
  var asking = '';
  function rowName() {
    var text = asking || (lastFound() || {}).text;
    return (S.searchTitle || 'Search') + (text ? ': ' + text : '');
  }

  function withSearch(shelves) {
    if (!searchHook || !shelves.length) return shelves;
    var last = lastFound();
    if (!pref('podcasts')) {
      var music = shelves.map(function (s) {
        if (s.id === LIBRARY_ID) return s;
        return Object.assign({}, s, { items: s.items.filter(function (i) { return i.type !== 'show' && i.type !== 'episode'; }) });
      }).filter(function (s) { return s.items.length; });
      if (music.length) shelves = music;
    }
    if (!pref('playstation')) shelves = shelves.filter(function (s) { return s.id !== FEATURED_ID && s.id !== GAMING_ID; });
    return [{ id: SEARCH_ID, name: rowName(), items: last ? last.items : shelves[0].items.slice(0, SEARCH_MAX) }].concat(shelves, tileHook ? { id: SETTINGS_ID, name: S.settingsTitle || 'Settings', items: settingRows() } : []);
  }

  /* ---- Settings: the last row in the menu ----
     Its tiles are switches. The payload keeps what was chosen, in settings.json. `on`: how it is until then. */
  var SETTINGS_ID = 'spcard-settings', SETTING = 'spcard-setting', tileHook = false, prefs = {}, prefChanges = 0;
  var SETTINGS = [
    { key: 'confirm', name: 'Confirm added songs', text: 'Notifications: added to queue, plays next, added to a playlist' },
    { key: 'keepSearch', name: 'Keep search results', text: 'For 10 minutes after closing Music' },
    { key: 'playlistControl', name: 'Playlist control', text: 'Options menu: add songs and albums to playlists, remove songs' },
    { key: 'playstation', name: 'PlayStation playlists', text: 'Featured on PlayStation and Gaming music rows', on: true, late: true },
    { key: 'podcasts', name: 'Podcasts', text: 'In rows like Recently played.\nOff: only in Your Episodes', on: true, late: true },
    { key: 'lyrics', name: 'Always show lyrics', text: 'The player opens with the lyrics on' }
  ];
  /* `late`: the rows only change at the next opening, and the text says so while there is something to see then.
     `before`: how a changed one was when Music was opened. */
  var before = {};
  function settingText(s) { return s.late && s.key in before && before[s.key] !== pref(s.key) ? 'Reopen Music to see the change' : s.text; }
  function pref(key) { return key in prefs ? prefs[key] : SETTINGS.some(function (s) { return s.key === key && !!s.on; }); }
  /* The shelves load before the menu is opened, and need to know what was chosen. */
  var prefsAsked = null;
  function firstPrefs() { return prefsAsked || loadPrefs(); }
  function settingRows() { return SETTINGS.map(function (s) { return { uri: 'spcard:setting:' + s.key, name: s.name, type: SETTING }; }); }
  function settingOf(row) { return row && row.type === SETTING ? SETTINGS.filter(function (s) { return row.uri === 'spcard:setting:' + s.key; })[0] : null; }
  /* Asked at each opening, because the other card may have changed them. */
  function loadPrefs() {
    var was = prefChanges;
    before = {};
    return prefsAsked = local('/settings').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || was !== prefChanges) return;
      SETTINGS.forEach(function (s) { if (typeof d[s.key] === 'boolean') prefs[s.key] = d[s.key]; else delete prefs[s.key]; });
      showSmart();
    }).catch(function (e) { log('settings:', e.message); });
  }
  function flip(s) {
    if (!(s.key in before)) before[s.key] = pref(s.key);
    prefs[s.key] = !pref(s.key);
    prefChanges++;
    log('setting', s.key, prefs[s.key] ? 'on' : 'off');
    if (s.key === 'playstation' && prefs[s.key]) refreshShelves().catch(function (e) { log('refresh:', e.message); });
    if (s.key === 'playlistControl' && prefs[s.key]) ownLists();
    if (s.key === 'lyrics' && !prefs[s.key]) lyricsOpen = false; /* Else it would stay as the last player had it. */
    showSmart();
    return local('/settings', JSON.stringify(prefs)).then(function (r) { if (!r.ok) throw new Error('not saved'); }).catch(function (e) { log('settings:', e.message); tell('Could not save the setting.'); });
  }
  /* The tile without its cover, and with Sony's switch at the right end. The whole row takes the press, so the switch
     itself gets no focus, as in Sony's own lists. */
  function drawSetting(r, s) {
    /* The line below it starts where the text does; Sony's leaves out the width of a cover. */
    if (r && r.props && Array.isArray(r.props.children)) r = withProps(r, { children: r.props.children.map(function (x) {
      return x && x.props && x.props.source && !x.props.testID ? withProps(x, { style: [].concat(x.props.style, { marginLeft: 16 }) }) : x;
    }) });
    return change(r, /-spcard-setting$/, function (row) {
      var text = [].concat(row.props.children).filter(function (x) { return x && x.props && !/-thumbnail$/.test(x.props.testID || ''); })[0];
      var knob = part(function () { return ReactLib.createElement(NativeLib.Switch, { value: pref(s.key), focusable: false, testID: 'spcard-switch-' + s.key }); }, undefined, 0, null, function () { return pref(s.key); });
      text = change(text, /-secondary-text$/, function (line) {
        return part(function () { return withProps(line, { numberOfLines: 2, children: settingText(s) }); }, undefined, 0, null, function () { return settingText(s); });
      });
      /* Sony's margin at the top is made for a cover. Without it the text sits in the middle of the row. */
      return withProps(row, { style: [].concat(row.props.style, { marginTop: 0 }), children: [withProps(text, { key: 'text', style: [].concat(text.props.style, { marginLeft: 0, height: 'auto', alignSelf: 'center' }) }), element(NativeLib.View, { key: 'switch', style: { flex: 1, alignItems: 'flex-end', justifyContent: 'center' } }, knob)] });
    });
  }

  /* Best matches first, then what Spotify lists by kind. */
  function fromSearch(d) {
    var r = path(d, 'searchV3'), seen = {};
    if (!r) throw new Error('no search result');
    var all = path(r, 'topResults.items.items') || [];
    (r.sections || []).forEach(function (s) { all = all.concat(path(s, 'items.items') || []); });
    return all.map(function (x) { var e = path(x, 'item.data'); return fromEntity(e, e && e.typedEntity); }).filter(function (i) {
      if (!i || seen[i.uri]) return false;
      return (seen[i.uri] = true);
    }).slice(0, SEARCH_MAX);
  }

  function fromWebSearch(j) {
    function list(kind, make) { return (path(j, kind + '.items') || []).map(make).filter(Boolean); }
    function plain(type) { return function (x) { return x && x.uri ? { uri: x.uri, name: x.name, type: type, image: pickImage(x.images), total: x.total_tracks, artists: (x.artists || []).map(function (a) { return a.name; }) } : null; }; }
    return list('tracks', function (t) { return fromWebTrack(t); }).concat(list('artists', plain('artist')), list('albums', plain('album')), list('playlists', fromWebPlaylist)).slice(0, SEARCH_MAX);
  }

  /* Spotify's search has only a few albums in it. When the best match is an artist, the artist's own albums follow
     the other results. They are part of the answer that the list of popular songs is made of. */
  var ALBUMS_MAX = 20;
  function withAlbums(items) {
    var artist = items[0];
    if (!artist || artist.type !== 'artist') return Promise.resolve(items);
    return within(gql(Q_ARTIST, { uri: artist.uri, includeTopTrackCoverArt: true }), 2500, 'albums').then(function (d) {
      var seen = {}, albums = (path(d, 'artistUnion.discography.albums.items') || []).map(function (x) {
        var a = path(x, 'releases.items.0');
        return a && a.uri && a.name ? { uri: a.uri, name: a.name, type: 'album', image: pickImage(path(a, 'coverArt.sources')), artists: [artist.name], playable: true } : null;
      }).filter(Boolean).slice(0, ALBUMS_MAX);
      items.forEach(function (i) { seen[i.uri] = true; });
      albums = albums.filter(function (a) { return !seen[a.uri]; });
      log('search:', albums.length, 'more albums of the artist');
      return items.concat(albums);
    }).catch(function (e) { log('albums of the artist:', e.message); return items; });
  }

  function search(text) {
    var n = ++searches, started = Date.now();
    asking = text;
    rename();
    return gql(Q_SEARCH, { searchString: text, limit: SEARCH_MAX, includeVideos: false }).then(fromSearch).catch(function (e) {
      log('search:', e.message);
      return web('/search?type=track,artist,album,playlist&limit=6&q=' + encodeURIComponent(text)).then(fromWebSearch);
    }).then(withAlbums).then(function (items) {
      return Promise.all([addCounts([{ items: items }]), addArtists([{ items: items }])]).then(function () {
        if (n !== searches) return; /* a newer search is running */
        log('search:', items.length, 'results in', Date.now() - started, 'ms');
        asking = '';
        if (!items.length) { bringBack(); rename(); tell('No results for "' + text + '".'); return; }
        found = { user: session && session.user, text: text, items: items, left: Date.now() };
        items.forEach(keep);
        showFound();
        rename();
      });
    }).catch(function (e) { log('search failed:', e.message); if (n === searches) { asking = ''; bringBack(); rename(); tell('Search is not available right now.'); } });
  }

  /* Puts the results into the open menu. A menu opened later gets them with its shelves. */
  var menu = null;
  function searchRow() { var row = menu && input && path(menu, 'state.playlistsSections.0'); return row && row.strandId === SEARCH_ID ? row : null; }
  function fill(row, tiles) {
    row.sections = tiles;
    if (path(menu, 'activeShelfInfo.strandId') === SEARCH_ID) menu.updatePlaylistDataSource(0);
  }
  function showFound() {
    var row = searchRow(), rows = findExport('strandCardToViewItems');
    if (row && rows) fill(row, rows(found.items.map(function (i) { return card(i); }), 'spotify'));
  }

  /* Sony redraws the left list the same way whenever the focus enters or leaves it. */
  function rename() {
    var row = searchRow(), name = rowName();
    if (!row || row.name === name) return;
    row.name = name;
    Promise.resolve().then(function () { return menu.updateShelvesDataSource(menu.state.playlistsSections); }).catch(function (e) { log('search row:', e.message); });
  }

  /* Leaving the music card ends the search: the next opening starts without one. With the setting "Keep search results"
     that is only so for a search that is still running, and results stay for KEEP_FOUND after the card was last open. */
  var KEEP_FOUND = 10 * 60 * 1000;
  function endSearch(leaving) {
    searches++;
    asking = '';
    oldTiles = [];
    if (found && leaving) found.left = Date.now();
    if (found && (!pref('keepSearch') || (!leaving && Date.now() - found.left > KEEP_FOUND))) found = null;
  }

  /* The list is empty from the press on Search until the results are there. Without results the one from before returns. */
  var oldTiles = [];
  function bringBack() { var row = searchRow(); if (row && !row.sections.length) fill(row, oldTiles); }

  /* Focus only marks a text field on the PS5, beginEdit() opens the keyboard. That takes half a second and
     is not reported (onBeginEditing stays silent), and drawing the field anew in that time closes it again.
     An open playlist covers the right side, so it is closed first, as Sony does for a press on any row. */
  function openKeyboard() {
    var row = searchRow();
    menu.clearTracklistDataSource();
    if (row.sections.length) oldTiles = row.sections;
    row.sections = [];
    menu.updatePlaylistDataSource(0);
    input.focus();
    input.beginEdit();
    log('keyboard asked for');
  }

  function typed(e) {
    log('keyboard closed');
    try { if (menu && input) menu.focusShelvesList(); } catch (x) { log('focus:', x.message); }
    try {
      var text = String(path(e, 'nativeEvent.text') || '').trim(), last = lastFound();
      if (text && !(last && last.text === text)) search(text); else bringBack();
    } catch (x) { log('search:', x.message); }
  }

  function setInput(x) { input = x; }

  function seek(x, id) {
    var hit = null;
    if (Array.isArray(x)) { x.some(function (y) { return (hit = seek(y, id)); }); return hit; }
    if (!x || typeof x !== 'object' || !x.props) return null;
    return x.props.testID === id ? x : seek(x.props.children, id);
  }

  /* The menu opens on the first row below Search, as it did before there was one. Sony always starts at row 0:
     in the list itself (the focus), and in the page, which then shows that row's tiles on the right. */
  function belowSearch(rows) { return !!rows && rows.length > 1 && !!rows[0] && rows[0].strandId === SEARCH_ID; }
  function hookRows(out) {
    var el = seek(out, 'shelves'), proto = el && el.type && el.type.prototype, draw = proto && proto.render;
    if (typeof draw !== 'function' || draw.__spcard) return;
    proto.render = function () {
      var on = belowSearch(this.props && this.props.shelvesItemsData);
      if (on && !this.__spcard) { this.__spcard = true; if (this.state && !this.state.focusedIndex) this.state.focusedIndex = 1; }
      var r = draw.apply(this, arguments);
      try { var list = on && seek(r, 'shelves-list'); if (list && list.props.initialFocusItem) list.props.initialFocusItem = { itemIndex: 1 }; } catch (e) { log('first row:', e.message); }
      var row = this.renderRow;
      if (typeof row === 'function' && !row.__spcard) {
        this.renderRow = function (x) {
          var tile = row.apply(this, arguments);
          try { if (x && x.strandId === CHOOSE_ID) hookChoiceRow(tile && tile.type); } catch (e) { log('add to playlist:', e.message); }
          return tile;
        };
        this.renderRow.__spcard = true;
        var shown = seek(r, 'shelves-list');
        if (shown) shown.props.renderRow = this.renderRow;
      }
      return r;
    };
    proto.render.__spcard = true;
    log('menu starts below search');
  }

  /* A tile that is a single song or episode. An album opens as a list, also with one song in it. */
  function oneSong(row) {
    if (!row || row.serviceName !== 'spotify') return false;
    var type = uriType(row.uri);
    return type === 'track' || type === 'episode';
  }

  function watchMenu(v) {
    menu = v;
    var press = v.onShelvesPress;
    if (typeof press !== 'function' || press.__spcard) return;
    v.onShelvesPress = function (row) {
      if (row && row.strandId === SEARCH_ID && searchRow() && typeof input.beginEdit === 'function') {
        try { openKeyboard(); return; } catch (e) { log('keyboard:', e.message); }
      }
      return press.apply(this, arguments);
    };
    v.onShelvesPress.__spcard = true;
    /* With nothing playing, Sony ends the loading by moving the focus to row 0. That is Search, while the right side shows the row below it. */
    var top = v.forceShelvesListFocusToTop;
    if (typeof top === 'function') v.forceShelvesListFocusToTop = function () {
      var list = v.shelvesListRef;
      if (!list || typeof list.setFocusIndex !== 'function' || !belowSearch(path(v, 'state.playlistsSections'))) return top.apply(this, arguments);
      list.setFocusIndex({ itemIndex: 1, sectionIndex: 0, animated: false, forceSetFocus: false });
      if (typeof list.scrollTo === 'function') list.scrollTo({ firstVisibleItemIndex: 0, animated: false });
    };
    var back = v.onHandleBack;
    /* Back from the player shows the list being played. One with a single song is skipped: back to the tiles. */
    if (typeof back === 'function') v.onHandleBack = function (e, scene) {
      if (scene !== 'player view' && choosingIn(v)) {
        if (path(e, 'keyEventType') === 'Repeat') return false;
        try { NativeLib.SystemSoundPS.playByID('psfx_cancel'); } catch (x) {}
        endChoice(v);
        return false;
      }
      var r = back.apply(this, arguments);
      try {
        var list = v.state.tracklistModel, uri = path(v, 'state.targetContext.contextUri');
        var old = scene === 'player view' && showsList(v, stale);
        if (scene === 'player view' && path(e, 'keyEventType') !== 'Repeat' && list && (old || (list.length === 1 && oneSong({ serviceName: 'spotify', uri: uri })))) {
          stale = '';
          v.clearTracklistDataSource();
          setTimeout(function () { try { if (!v.state.tracklistModel) v.focusPlaylists(); } catch (x) { log('focus:', x.message); } }, 100);
        }
      } catch (x) { log('back:', x.message); }
      return r;
    };
    var open = v.onPlaylistsPress;
    /* Such a tile plays when pressed. Sony would open a list with only that song in it. */
    if (typeof open === 'function') v.onPlaylistsPress = function (row) {
      if (settingOf(row)) { flip(settingOf(row)); return Promise.resolve(); }
      if (choosingIn(v)) { if (row && uriType(row.uri) === 'playlist') chosen(v, row.uri); return Promise.resolve(); }
      try {
        if (oneSong(row) && v.state.theMusicServices.isServiceReady(row.serviceName)) {
          wholeSong(row.uri);
          return v.playContextByUri(row.uri, 0, SPOTIFY_SERVICE, Object.assign({}, row, { itemType: row.type, strandType: row.type, pressedTile: true }));
        }
      } catch (e) { log('play tile:', e.message); }
      var it = this, all = arguments;
      stale = '';
      opened = row && { uri: row.uri, taken: 0, again: function () { opened.taken = 0; return open.apply(it, all); } };
      return open.apply(this, arguments);
    };
    var move = v.onShelvesFocusItemChanged;
    if (typeof move === 'function') v.onShelvesFocusItemChanged = function (e) {
      if (held && e && e.itemIndex !== held.at) log('menu: focus on row', e.itemIndex, 'instead of', held.at);
      /* -1: not a move by the user, the shelves have just loaded. */
      if (e && e.itemIndex === 0 && path(v, 'activeShelfInfo.strandIndex') === -1 && belowSearch(path(v, 'state.playlistsSections'))) return move.call(this, { itemIndex: 1 });
      return move.apply(this, arguments);
    };
  }

  /* The PS5 keeps the rows that Sony's server sent in a database ("banjo"), from the time when the console was on PSN.
     The menu shows those first and then never asks for ours: "Featured on PlayStation", but no search and no playlists. */
  function hookStored(proto) {
    var real = proto && proto.validateBgsStrandData;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.validateBgsStrandData = function (stored, service) {
      if (service !== 'spotify') return real.apply(this, arguments);
      log('rows stored by Sony are not used');
      return false;
    };
    proto.validateBgsStrandData.__spcard = true;
  }

  /* An unseen text field next to the menu, the way Sony's equalizer screen asks for a name. */
  function hookSearch(proto) {
    var draw = proto && proto.renderHome, Field = NativeLib && NativeLib.TextInput;
    if (typeof draw !== 'function' || typeof proto.updatePlaylistDataSource !== 'function' || !Field || !ReactLib || !ReactLib.Fragment || draw.__spcard) return;
    proto.renderHome = function () {
      try { watchMenu(this); } catch (e) { log('search:', e.message); }
      var home = draw.apply(this, arguments);
      try { hookRows(home); } catch (e) { log('first row:', e.message); }
      return ReactLib.createElement(ReactLib.Fragment, null, home, ReactLib.createElement(Field, {
        editOnFocus: 'none', ref: setInput, focusable: false, keyboardWindowTitle: S.searchTitle || 'Search', keyboardWindowType: 'dialog', dimBackground: true, maxLength: 50, defaultValue: '', autoCapitalize: 'none',
        style: { opacity: 0, width: 0, height: 0, position: 'absolute', top: 0, left: 0 }, testID: 'spcard-search-input', onEndEditing: typed
      }));
    };
    proto.renderHome.__spcard = true;
    ['componentDidMount', 'componentWillUnmount'].forEach(function (name) {
      var real = proto[name];
      if (typeof real === 'function') proto[name] = function () { choosing = null; chooseAsk++; endSearch(name === 'componentWillUnmount'); if (name === 'componentDidMount') loadPrefs(); return real.apply(this, arguments); };
    });
    searchHook = true;
    log('search row added');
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
      return sameUser().then(n[1] === 'link' ? knownUser : function () { return getSession(); }).then(function (s) {
        if (!s) return { status: 404, body: NOT_LINKED };
        return { status: 200, body: n[1] === 'token' ? { accessToken: s.token } : { accountId: 'me', partnerAccountId: s.user, partnerId: 'spotify' } };
      });
    }
    /* The card treats the user as signed out when it cannot get this list. */
    if (/\/connectAccount\/v\d+\/countryConfig\/[A-Za-z]{2}$/.test(p) && method === 'GET') return Promise.resolve({ status: 200, body: { partners: ['spotify', 'twitch', 'youtube'] } });
    if (p.indexOf('/api/music/v2/mc/') !== 0) return null;
    /* Asked once for "apple,spotify". Without it every press in the card opens Sony's account linking. */
    if (/\/mc\/me\/partner\/profile$/.test(p) && method === 'GET') return sameUser().then(knownUser).catch(function () { return null; }).then(function (s) {
      /* The card is about to ask for the shelves. Only with a running player: this must not start one. */
      if (s && s.token) loadShelves().catch(function () {});
      return { status: 200, body: { apple: { partner: 'apple', linked: false }, spotify: { partner: 'spotify', linked: !!s, explicitSettings: false } } };
    });
    var partner = q.partner || q.partnerName || q.partnerId;
    if (partner && partner !== 'spotify') return null;
    if (/\/mc\/homeCard$/.test(p)) return partner === 'spotify' ? sameUser().then(loadShelves).then(function (s) { return { status: 200, body: homeCard(withSearch(s)) }; }) : null;
    if (/\/mc\/strands\//.test(p)) {
      if (partner !== 'spotify') return null;
      var id = decodeURIComponent(p.split('/').pop());
      return loadShelves().then(function (all) {
        var s = withSearch(all).filter(function (x) { return x.id === id; })[0];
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

  /* The mini player in the Control Center. Sony takes it away when PSN reports "signed out", which it does once after
     each start of the menus. With a song that goes on playing (see findLost) it had just come up then. */
  function keepMiniPlayer(Service) {
    var proto = Service && Service.prototype, real = proto && proto.onContextChange, remove = proto && proto.removeCard;
    if (typeof real !== 'function' || typeof remove !== 'function' || typeof proto.musicCoreReleased !== 'function' || real.__spcard) return;
    proto.onContextChange = function (x) {
      var now = x && x.connectionStatus;
      if (now) note('MINI', x.type, 'signed in:', now.signedIn, 'connected:', now.connected);
      if (now && now.signedIn === 'no' && now.connected !== 'no') x = Object.assign({}, x, { connectionStatus: Object.assign({}, now, { signedIn: 'yes' }) });
      return real.call(this, x);
    };
    proto.onContextChange.__spcard = true;
    proto.removeCard = function () { note('MINI removed'); return remove.apply(this, arguments); };
    var update = proto.updateMusicMetadata;
    if (typeof update === 'function') proto.updateMusicMetadata = function () { note('MINI shown or updated'); return update.apply(this, arguments); };
    log('mini player stays without PSN');
  }

  /* The song list builds its Options menu here. Adds "Add to queue" above Sony's own entry. An entry that would do
     nothing is left out: no queueing while nothing plays or for an unavailable song, no "Add to queue" for a song
     that is in "Next up", and no menu at all on the shuffle row. */
  function addQueueItem(List) {
    var proto = List && List.prototype, real = proto && proto.createContextMenuItems;
    if (typeof real !== 'function' || typeof proto.updateTracklistModel !== 'function' || real.__spcard) return false;
    proto.createContextMenuItems = function () {
      var list = this, at = null;
      try { at = list.getTrackListDataFromRowIndex(list.focusedIndex); } catch (e) {}
      if (at && at.id === 'spcard-shuffle') return Promise.resolve([]);
      return Promise.all([real.apply(list, arguments), at && at.serviceName === 'spotify' ? listFor(at) : '', removableFrom(at), canQueue()]).then(function (r) {
        var items = r[0], plays = r[1], mineToo = r[2], queues = r[3], more = [], Button;
        try {
          var row = list.getTrackListDataFromRowIndex(list.focusedIndex), type = row && uriType(row.uri);
          if (row && row.serviceName === 'spotify' && (type === 'track' || type === 'episode') && items && items[0]) {
            Button = items[0].type;
            if (queues && row.isPlayable !== false && String(row.context).indexOf(MARK + NEXT) < 0) more = queueEntries(Button, 'tracklist', row);
            if (plays) more.push(addEntry(Button, 'tracklist', row, plays));
            if (canChoose(row)) more.push(chooseEntry(Button, 'tracklist', row));
            items = nextItems(row, Button).concat(more, items);
            if (mineToo && at && row.uri === at.uri) items.push(removeEntry(Button, row, mineToo, list));
          }
        } catch (e) { log('options menu:', e.message); }
        return items;
      });
    };
    proto.createContextMenuItems.__spcard = true;
    var source = proto.updateTracklistModel;
    proto.updateTracklistModel = function (rows) { return source.call(this, own && rows === own.rows ? own.given : rows); };
    var draw = proto.render;
    proto.render = function () { albumRows(this); catchKeys(this); watchRows(this); return hidden(this) ? null : draw.apply(this, arguments); };
    log('queue entry added to the song list');
    return true;
  }

  function queueEntries(Button, id, row) {
    return [ReactLib.createElement(Button, { label: S.queueTitle || 'Add to queue', testID: id + '-option-add-to-queue', onPress: function () { addToQueue(row.uri); } }),
      ReactLib.createElement(Button, { label: S.playNextTitle || 'Play next', testID: id + '-option-play-next', onPress: function () { playNext(row.uri); } })];
  }

  /* The same for the tiles, which have an Options menu of their own. */
  function addTileQueueItem(List) {
    var proto = List && List.prototype, real = proto && proto.createContextMenuItems;
    if (typeof real !== 'function' || typeof proto.updatePlaylistModel !== 'function' || real.__spcard) return;
    proto.createContextMenuItems = function (row) {
      if (settingOf(row) || choosingIn(menu)) return Promise.resolve([]);
      var one = oneSong(row);
      return Promise.all([real.apply(this, arguments), one ? listFor(row) : '', one && canQueue()]).then(function (r) {
        var items = r[0], plays = r[1], queues = r[2], more, Button = items && items[0] && items[0].type;
        try {
          if (one && Button) {
            more = queues && row.isPlayable !== false ? queueEntries(Button, 'playlist-list', row) : [];
            if (plays) more.push(addEntry(Button, 'playlist-list', row, plays));
            if (canChoose(row)) more.push(chooseEntry(Button, 'playlist-list', row));
            /* Pressing such a tile plays it already, so Sony's "Play Now" goes, as in a list of songs. */
            items = more.concat(items.filter(function (x) { return !(x && x.props && x.props.testID === 'playlist-list-option-play-now'); }));
          } else if (Button && canChoose(row)) {
            /* An album: below Sony's "Play Now". */
            var now = items.map(function (x) { return path(x, 'props.testID'); }).indexOf('playlist-list-option-play-now');
            items.splice(now + 1, 0, chooseEntry(Button, 'playlist-list', row));
          }
        } catch (e) { log('options menu:', e.message); }
        return items;
      });
    };
    proto.createContextMenuItems.__spcard = true;
    log('queue entry added to the tiles');
  }
  /* Sony writes "Album - 1 song" under a tile, but nothing under a song, an artist or an episode, and only "77 episodes" under a podcast. */
  function addTileArtist(Tile) {
    var proto = Tile && Tile.prototype, real = proto && proto.captionBuilder;
    if (typeof real !== 'function' || typeof proto.titleBuilder !== 'function' || real.__spcard) return;
    proto.captionBuilder = function (total, type) {
      var p = this.props || {}, artist = typeof p.artist === 'string' ? p.artist.trim() : '';
      if (p.serviceName !== 'spotify') return real.apply(this, arguments);
      if (type === 'track' && artist) return { captionText: artist };
      if (type === 'artist') return { captionText: S.artistText || 'Artist' };
      if (type === SETTING) return { captionText: (settingOf(p) || {}).text || '' };
      var podcast = S.podcastText || 'Podcast';
      if (type === 'episode') return { captionText: podcast + (artist ? ' - ' + artist : '') };
      var r = real.apply(this, arguments);
      if (type === 'show') {
        var count = r && r.captionText;
        if (typeof count === 'string') count = count.trim();
        if (!count) return { captionText: podcast };
        /* On the PS5 "77 episodes" is no plain text, so it is joined the way Sony joins "Album - 1 song". */
        try { return { captionText: NativeLib.I18nPS.tByValue('%1% %2% %3%', { 1: podcast, 2: '-', 3: count }) }; } catch (e) { return r; }
      }
      return r;
    };
    proto.captionBuilder.__spcard = true;
    var draw = proto.render;
    if (NativeLib && NativeLib.Switch) {
      proto.render = function () {
        var r = draw.apply(this, arguments), s = settingOf(this.props);
        return s ? drawSetting(r, s) : r;
      };
      tileHook = true;
    }
    log('artists added to the tiles');
  }
  var ReactLib = null;

  /* DJ talks between songs. The player reports those clips ("Welcome" by "DJ X") without a cover,
     so they get the one of the DJ playlist. */
  function fillInfo(i) {
    /* For an episode the player names the publisher instead of the show, and for a song only the first artist. */
    var kind = i && uriType(i.srcUri), part = (kind === 'episode' || kind === 'track') && songs[i.srcUri];
    if (part && part.artists.length && 'artistName' in i) i = Object.assign({}, i, { artistName: part.artists.join(', ') });
    else if (kind === 'track' && i.artistName) firstOnly = i.srcUri;
    if (!i || i.contextUri !== DJ || i.coverArtUri) return i;
    var dj = findItem(DJ);
    return dj && dj.image ? Object.assign({}, i, { coverArtUri: dj.image }) : i;
  }

  /* Every event of the player passes through here on its way to the card. */
  function fillEvents(x) {
    var proto = x && x.BasePlayer && x.BasePlayer.prototype, real = proto && proto.emit;
    if (typeof real !== 'function' || real.__spcard) return;
    proto.emit = function (name, data) { 
      /* Between a skip and its end the player still says old times, and the progress bar would jump back. */
      if (name === 'progress' && data && data.serviceType === SPOTIFY_SERVICE && data.progressMs !== undefined && Date.now() < aimUntil) data = Object.assign({}, data, { progressMs: Math.round(songTime()) });
      var r = real.call(this, name, fillInfo(data));
      if (data && data.serviceType === SPOTIFY_SERVICE) speaker = this;
      try { onPlayerEvent(name, data); } catch (e) { log('next songs:', e.message); }
      return r;
    };
    proto.emit.__spcard = true;
  }

  /* When the menus start anew while a song plays, the PS5 forgets which one it is until the next song: the player goes
     on, but its info has no address and no title. Sony's page then takes no presses at all, not even pause. Spotify's
     server still knows the song. It can also be the song of a phone, so it only counts when it is as long as the one here.
     `lost`: what was found for this song. The session is not asked for here, because signing in asks the player as well. */
  var lost = null, LOST_WAIT = 4000;
  function isLost(i) { return !!i && i.result === 0 && i.serviceType === SPOTIFY_SERVICE && i.srcId > 0 && !i.srcUri && i.durationMs > 0; }
  function sessionSoon(until) {
    if (session || Date.now() >= until) return Promise.resolve(session);
    return pause(100).then(function () { return sessionSoon(until); });
  }
  function findLost(i, wait) {
    if (!isLost(i)) { if (i && i.srcUri) lost = null; return i; }
    return sessionSoon(wait ? Date.now() + LOST_WAIT : 0).then(function (s) {
      if (!s) return i;
      if (!lost || lost.srcId !== i.srcId || lost.length !== i.durationMs || (lost.failed && Date.now() - lost.at > S.second)) {
        var mine = lost = { srcId: i.srcId, length: i.durationMs, at: Date.now(), failed: false };
        mine.song = within(spotify(STATE, s.token), 2500, 'the song that plays').then(function (r) {
          var p = path(r, 'player_state'), uri = path(p, 'track.uri'), m = path(p, 'track.metadata') || {};
          if (!uri || !(Math.abs((p.duration || m.duration) - i.durationMs) < 1000)) throw new Error('Spotify has another song');
          log('the menus forgot the song, Spotify still knows it');
          return { srcUri: uri, contextUri: p.context_uri || '', mediaName: m.title || '', artistName: m.artist_name || '', albumName: m.album_title || '', coverArtUri: m.image_large_url || m.image_url || '', mediaId: lastPart(uri) };
        }).catch(function (e) { mine.failed = true; log('the song that plays:', e.message); return null; });
      }
      return lost.song.then(function (song) {
        if (!song) return i;
        if (!playing) { playing = song.srcUri; if (view) askLyrics(); }
        return Object.assign({}, i, song);
      });
    });
  }

  var playInfo = null;
  function fillPlayInfo(media) {
    var real = media && media.GetCurrentPlayInfo;
    if (typeof real !== 'function' || real.__spcard) return;
    function ask(args, wait) { return Promise.resolve(real.apply(media, args)).then(function (i) { return findLost(i, wait); }).then(fillInfo); }
    playInfo = function (a) { return ask([a], false); };
    function filled() { return ask(arguments, true); }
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
        if (!styles && x && x.NativeModules && x.StyleSheet && typeof x.StyleSheet.create === 'function') { styles = x.StyleSheet; NativeLib = x; }
      } catch (e) {}
    } });
    if (!React || !styles) return false;
    ReactLib = React;
    for (var n in c) try { if (c[n] && c[n].exports) { watchPage(c[n].exports); fillEvents(c[n].exports); addQueueItem(c[n].exports.default); addTileQueueItem(c[n].exports.default); addTileArtist(c[n].exports.default); addSmartIcon(c[n].exports); addSmartEntry(c[n].exports); addPlayingMark(c[n].exports.default); addSmallMark(c[n].exports.default); addPlus(c[n].exports.default); addPanelLayer(c[n].exports); keepMiniPlayer(c[n].exports.default); } } catch (e) {}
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
        try { watchPage(module.exports); fillEvents(module.exports); addQueueItem(module.exports.default); addTileQueueItem(module.exports.default); addTileArtist(module.exports.default); addSmartIcon(module.exports); addSmartEntry(module.exports); addPlayingMark(module.exports.default); addSmallMark(module.exports.default); addPlus(module.exports.default); addPanelLayer(module.exports); keepMiniPlayer(module.exports.default); } catch (e) {}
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
    wrapBack(nm && nm.VshNMMediaModule);
    fillPlayInfo(nm && nm.VshNMMediaModule);
    watchSkips(nm && nm.VshNMMediaModule);
    log('installed, token hook', ok ? 'ok' : 'MISSING', 'play hook', plays ? 'ok' : 'MISSING', 'page hook', page ? 'ok' : 'MISSING');
    loadPrefs();
    setTimeout(function () { loadEarly(4); }, 3000);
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
    return Promise.resolve(playInfo ? playInfo({ serviceType: SPOTIFY_SERVICE }) : media.GetCurrentPlayInfo({ serviceType: SPOTIFY_SERVICE })).then(function (i) {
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
    takeLogin(i).catch(function (e) { savedFor = null; log('remember login:', e.message); });
  }
  function takeLogin(i) {
    return askPlayer(i.srcId, { func: ASK_LOGIN, args: [] }, function (m, ours) {
      if (ours && m.payload === false) throw new Error('already handed out');
      var a = m.eventId === LOGIN_EVENT && m.eventArgs;
      return a && a.canonical_username && a.credentials ? { canonical_username: a.canonical_username, credentials: a.credentials } : undefined;
    }).then(function (l) { return local('/login', JSON.stringify(l)); }).then(function (r) {
      if (!r.ok) throw new Error('not saved');
      log('login remembered, or kept the one that works');
    });
  }

  /* Somebody else can pick the PS5 on their phone while the player keeps running. The token from before still works, so
     nothing fails, and the card would go on with the other user's playlists. So each opening looks whether the player has
     a new login to hand out. The other card may have been given it already, hence the look at the saved one too. */
  var userCheck = null, checkedAt = 0, switchedTo = '';
  function sameUser() {
    if (!session || Date.now() - checkedAt < 2 * S.second) return userCheck || Promise.resolve();
    checkedAt = Date.now();
    return userCheck = player().then(function (i) {
      if (!i) return;
      return within(takeLogin(i), 700, 'the new login').catch(function () {}).then(savedLogin).then(function (l) {
        var user = l && l.canonical_username;
        /* `switchedTo`: should Spotify ever write the two names differently, this happens only once. */
        if (!user || !session || user === session.user || user === switchedTo) return;
        switchedTo = user;
        log('another user has signed in');
        session = null; dropCaches();
        return getSession(true);
      });
    }).catch(function (e) { log('looking for another user:', e.message); }).then(function () { userCheck = null; });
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

  /* The card can only say "Can't load" until somebody has signed in, so a message says what to do. One opening asks
     for the login several times, hence at most once a minute. */
  var phoneAsked = 0;
  function askForPhone() {
    if (Date.now() - phoneAsked < 60000) return;
    phoneAsked = Date.now();
    tell(S.phoneText || 'Spotify: play a song on your phone and pick this PS5 there. Then open Music again.');
  }

  /* First sign-in: the phone finds the PS5 only while the player runs, and nothing else starts it. */
  function waitForPhone() {
    return local('/start', '').then(function (r) {
      if (!r.ok) return null; /* the other card is doing it */
      return startPlayer().then(function () { log('no login yet: player started, pick the PS5 on the phone'); askForPhone(); return null; });
    }).catch(function (e) { gaveUp = Date.now(); log('start for the phone:', e.message); return null; });
  }

  /* `running` is a player that is signed out or cannot get tokens, or null when there is none. `out`: it is signed out. */
  function restoreLogin(running, out) {
    if (Date.now() - gaveUp < RETRY_AFTER) return Promise.resolve(null);
    var began = Date.now();
    return savedLogin().then(function (l) {
      if (!l && !running) return waitForPhone();
      if (!l) { log('no remembered login for the player'); if (out) askForPhone(); return null; }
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

  /* ---- Ready before the card is opened ----
     The payload was just loaded or the menus started anew. The player is started, signed in and asked for the
     shelves right away, so that the first opening does not wait for that. Not without a saved login, because then
     the user has to pick the PS5 on the phone first, and not while another service has the music. */
  function loadEarly(tries) {
    var began = Date.now();
    if (homeCache || homeLoad) return Promise.resolve(); /* opened already */
    return Promise.all([savedLogin(), player(), otherMusic()]).then(function (r) {
      if (!r[0] || (!r[1] && r[2])) { log('not loading early:', r[0] ? 'other music' : 'no saved login'); return; }
      return getSession().then(function (s) {
        if (s) return refreshShelves().then(function () { log('ready before opening, in', Date.now() - began, 'ms'); });
        gaveUp = 0; /* The opening may try at once. */
        /* The other card may be the one that starts the player. */
        if (tries > 1) return pause(5 * S.second).then(function () { return loadEarly(tries - 1); });
      });
    }).catch(function (e) { gaveUp = 0; log('loading early:', e.message); });
  }
  function otherMusic() {
    var nm = nativeModules(), media = nm && nm.VshNMMediaModule;
    if (!media || typeof media.GetCurrentServiceType !== 'function') return Promise.resolve(false);
    return Promise.resolve(media.GetCurrentServiceType()).then(function (r) {
      var type = r && typeof r === 'object' ? r.serviceType : r;
      log('music service now:', JSON.stringify(r));
      return type > 0 && type !== SPOTIFY_SERVICE;
    }, function (e) { log('music service:', e.message); return true; });
  }
  S.loadEarly = loadEarly;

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
            if (!a.ok) return restoreLogin(i, true);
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
  /* That something worked is only said when the user wants it, see "Settings". */
  function confirm(what, uri) {
    var song = songs[uri] || findItem(uri);
    if (pref('confirm')) tell(what + (song && song.name ? ': ' + shortName(song.name) : '.'));
  }
  /* A message can have 200 bytes, and a character can need three. */
  function shortName(name) { return name.length > 60 ? name.slice(0, 58).replace(/[\uD800-\uDBFF]$/, '') + '\u2026' : name; }

  /* "Play next": added to the queue as always, and then put before the other queued songs, the way a song is moved in
     "Next up". When that fails it is still in the queue. The server needs a moment to learn about the new song, and can
     list another edition of it, with another address. So it is the one that was not there before. One press at a time. */
  var nextLine = Promise.resolve(), addedAt = {};
  function playNext(uri) { return nextLine = nextLine.then(function () { return putNext(uri); }); }
  function putNext(uri) {
    function queue(p) { return (p.next_tracks || []).filter(function (t) { return t.provider === 'queue'; }); }
    function newOne(p, before) {
      var old = before.slice(), fresh = queue(p).map(function (t) { return t.uri; }).filter(function (x) { var n = old.indexOf(x); if (n >= 0) old.splice(n, 1); return n < 0; });
      if (fresh.indexOf(uri) >= 0) return uri;
      /* Not one that was added with another press just now. */
      return fresh.filter(function (x) { return !(Date.now() - addedAt[x] < 15 * S.second); }).pop() || null;
    }
    function arrived(before, tries) {
      return pause(0.4 * S.second).then(playerState).then(function (p) {
        var it = newOne(p, before);
        if (it) return it;
        if (tries < 2) { log('play next: the song did not show up in the queue,', before.length, 'before,', queue(p).length, 'now'); return null; }
        return arrived(before, tries - 1);
      });
    }
    return playerState().then(function (p) { return queue(p).map(function (t) { return t.uri; }); }, function () { return []; }).then(function (before) {
      return addToQueue(uri, true).then(function (added) {
        if (!added) return;
        return arrived(before, 10).then(function (it) {
          if (!it) { tell('Added to the queue, but maybe not as the next song.'); return; }
          if (it !== uri) log('play next: queued as another edition');
          return changeQueue(function (p) {
            var next = (p.next_tracks || []).slice(), first = next.indexOf(queue(p)[0]), at = first;
            next.forEach(function (t, n) { if (t.provider === 'queue' && t.uri === it) at = n; });
            if (at === first) return null; /* Alone in the queue, or it plays already. */
            next.splice(first, 0, next.splice(at, 1)[0]);
            return next;
          }).then(function (moved) {
            log(moved ? 'put first in the queue' : 'plays next already');
            if (moved) { queued.some(function (x, n) { if (x.uri === uri && n === queued.length - 1) queued.unshift(queued.pop()); return x.uri === uri; }); refreshTwice(); }
            confirm('Plays next', uri);
          });
        });
      });
    }).catch(function (e) { log('play next:', e.message); tell('Could not put the song first. It is at the end of the queue.'); });
  }

  /* The same request Spotify's own app sends for "Add to queue". Resolves to true when it worked. */
  function addToQueue(uri, quiet) {
    var why = 'Could not add to queue. Play something first.';
    keeping = null;
    return player().then(function (i) {
      if (!i) throw new Error('player is not running');
      /* While DJ plays, the player accepts the song and then ignores it. */
      if (i.contextUri === DJ) { why = 'The queue is not available while DJ is playing.'; throw new Error('not while DJ plays'); }
      return askPlayer(i.srcId, { func: ENQUEUE, args: [uri], ns: 'play' }, function (m, ours) { return ours || undefined; }).then(function (r) { var song = songs[uri] || findItem(uri); if (song) { queued.push(song); queuedAt = Date.now(); } refreshTwice(); return r; });
    }).then(function () {
      log('added to the queue');
      addedAt[uri] = Date.now();
      if (!quiet) confirm('Added to queue', uri);
      return true;
    }, function (e) { log('queue:', e.message); tell(why); });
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
  var shuffleAsk = 0;
  function shuffleOn(media) {
    var ask = ++shuffleAsk;
    return keepTrying(function () {
      if (ask !== shuffleAsk) return Promise.resolve('left');
      return player().then(function (i) {
        if (!i) return null;
        if (i.shuffleMode === 1) return true;
        return Promise.resolve(media.PlayerCommand({ command: media.PlayerCommands.shuffleOnCommand, srcId: i.srcId, playbackSource: i.playbackSource })).then(function () { return null; });
      });
    }, 10, 2).then(function (on) { if (on !== 'left') log(on ? 'shuffle is on' : 'shuffle did not turn on'); });
  }
  /* For a song pressed in an album. Waits until the album plays: Spotify remembers shuffle for each list, and
     the one before should keep its own. Every press starts a new player, which says that shuffle is off until its
     song has started, so "off" only counts after that, and twice in a row. */
  function shuffleOff(media, uri) {
    var ask = ++shuffleAsk, seen = '', before = songStarts, off = 0;
    return keepTrying(function () {
      if (ask !== shuffleAsk) return Promise.resolve('left');
      return player().then(function (i) {
        seen = i ? i.contextUri + ' shuffle ' + i.shuffleMode + ' songs started ' + (songStarts - before) : 'no player';
        if (!i || i.contextUri !== uri || (i.shuffleMode !== 1 && songStarts === before)) return null;
        if (i.shuffleMode !== 1) return ++off > 1 || null;
        off = 0;
        return Promise.resolve(media.PlayerCommand({ command: media.PlayerCommands.shuffleOffCommand, srcId: i.srcId, playbackSource: i.playbackSource })).then(function () { return null; });
      });
    }, 20, 4).then(function (done) { if (done !== 'left') log(done ? 'album in order' : 'album may not be in order: ' + seen); });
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
        if (where !== 'shuffle') return start(Object.assign({}, a, { uri: uri, offset: +where })).then(function (r) {
          if (uriType(uri) === 'album' && r && !r.result) shuffleOff(media, uri);
          return r;
        });
        return randomPosition(uri).then(function (n) {
          log('shuffle play from', n);
          return start(Object.assign({}, a, { uri: uri, offset: n, offsetUri: '' }));
        }).then(function (r) { if (r && !r.result) shuffleOn(media); return r; });
      }
      return start(a);
    }
    function start(a) {
      trail = expect = null;
      todo = 0;
      playCalls++;
      dropBurst();
      songLength = 0; /* Told anew with the song, except when it is the one that plays already. */
      var calls = playCalls, starts = songStarts;
      note('PRESS play', a && a.uri, 'offset', a && a.offset);
      var p = real.call(media, a);
      if (!a || a.serviceType !== SPOTIFY_SERVICE || !/^spotify:/.test(a.uri || '')) return p;
      function failed(why, finish) {
        log('play call failed:', why, 'title', a.titleId, 'offset', a.offset, 'source', a.playbackSource);
        return handToPlayer(a).then(function (r) { log('played through the player'); return r; }, function (e) { log('player:', e.message); return finish(); });
      }
      return Promise.resolve(p).then(function (r) {
        if (r && r.result) return failed('result ' + r.result, function () { return r; });
        log('play call ok');
        setTimeout(function () { missedStart(a.uri, calls, starts); }, 1.5 * S.second);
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

  /* The diary, in development mode only: each press, each command we send, each song that starts, and the queue
     whenever it changes, so that a problem can be followed afterwards. Read with ui-research/diary.py. */
  var titles = {}, lastQueue = '';
  function note() { if (cardLogOn) S.onLog('>> ' + [].slice.call(arguments).join(' ')); }
  function titleOf(t) {
    var uri = t.uri || String(t), name = path(t, 'metadata.title') || path(songs[uri], 'name') || titles[uri];
    if (name) titles[uri] = name;
    return (path(t, 'metadata.provider') === 'enhanced_recommendation' ? '*' : '') + (name || uri.split(':').pop().slice(0, 6));
  }
  function queueLine(p) {
    var next = p.next_tracks || [], line = function (l) { return l.map(titleOf).join(' / '); };
    return 'QUEUE now ' + titleOf(p.track) + ' (place ' + (p.index ? p.index.track : 'none') + (p.is_paused ? ', paused' : '') + ') | before: ' + line((p.prev_tracks || []).slice(-5)) + ' | next ' + next.length + ': ' + line(next.slice(0, 12)) +
      ' | shuffle ' + path(p, 'options.shuffling_context') + ' ' + path(p, 'options.modes.context_enhancement') + (trail ? ' | kept: ' + trail.back.slice(-5).map(titleOf).join(' / ') : '');
  }
  function diary() {
    var wait = function () { setTimeout(diary, 700); };
    if (!S._test.player || !session) return wait();
    authed(function (t) { return spotify(STATE, t); }).then(function (r) {
      var p = path(r, 'player_state'), line = p && p.track ? queueLine(p) : 'QUEUE nothing plays';
      if (line !== lastQueue) note(lastQueue = line);
    }).catch(function (e) { note('QUEUE not readable:', e.message); }).then(wait);
  }

  var cardLogOn = false;
  function dev() {
    local('/dev').then(function (r) { return r.ok ? r.text() : null; }).then(function (src) {
      if (src == null) return;
      if (!cardLogOn) { cardLogOn = true; showCardLog(); diary(); }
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
  S.forget = function () { session = null; dropCaches(); savedFor = null; gaveUp = 0; userCheck = null; checkedAt = 0; switchedTo = ''; };
  S._test = { gql: gql, traceRows: traceRows, hidden: hidden, blank: function () { return blank; }, watchMusicPage: watchMusicPage, answer: answer, skipping: function () { return working; }, findExport: findExport, loadPrefs: loadPrefs, search: search, noCalm: function () { CALM = GAP = 0; }, playerState: playerState, uriType: uriType, pickImage: pickImage };
  }
})(globalThis);
