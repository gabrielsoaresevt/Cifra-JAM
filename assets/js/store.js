/**
 * store.js — Camada única e assíncrona de dados do Cifra JAM (equivalente ao api.js do GranaSync)
 *
 * Fase 1 (atual): carrega o catálogo inicial de data/cifras.json (com fallback embutido para file://)
 * e persiste integralmente todas as cifras, edições, cópias, favoritos, tons preferidos,
 * setlists e preferências no localStorage do navegador.
 *
 * Migração futura para PHP + MySQL:
 * Basta substituir o corpo dos métodos async abaixo por chamadas fetch('api/...'),
 * mantendo os contratos de retorno intactos para toda a interface.
 */

(function (global) {
  'use strict';

  const DEFAULT_CHORD_COLOR = '#0284C7';
  const LEGACY_DEFAULT_COLORS = new Set(['#E07000', '#e07000', '#6366F1', '#6366f1']);

  const STORAGE_KEYS = {
    SONGS: 'cifra_jam_songs_v1',
    FAVORITES: 'cifra_jam_favorites_v1',
    PREFERRED_KEYS: 'cifra_jam_preferred_keys_v1',
    SETLISTS: 'cifra_jam_setlists_v1',
    EDITOR_DRAFT: 'cifra_jam_editor_draft_v1',
    SETTINGS: 'cifra_jam_settings_v1',
  };

  const DEFAULT_SETTINGS = {
    theme: 'light',
    fontScale: 1,
    chordColor: DEFAULT_CHORD_COLOR,
    fontSize: 10.5,
    editorViewMode: 'split',
    sidebarCollapsed: false,
    editorSideCollapsed: false,
  };

  // Catálogo inicial embutido (espelho de data/cifras.json) para uso offline inclusive via file://
  const FALLBACK_SONGS = [
    {
      id: 'fica-jesus-medley',
      title: 'Fica Jesus / Deus Está Neste Lugar / Homem Das Mãos Furadas / Homem de Branco',
      artist: 'Eurice Diniz',
      key: 'Eb',
      originalKey: 'Eb',
      bpm: 68,
      category: 'Adoração',
      fontSize: 10.5,
      chordColor: DEFAULT_CHORD_COLOR,
      updatedAt: '2026-12-12',
      content: `[Intro] Eb9  Ab9  Cm7  Bb  Ab9

      Eb9
Uma coisa eu"tou" sentindo aqui agora
          Bb            Eb9   Ab/C Bb/D
Que Deus está, neste lugar
      Eb9            Eb4          Eb
Uma coisa eu"tou" sentindo aqui agora
             Bb         Eb9
Que Deus está, neste lugar

 Eb9    Eb/G       Ab9
Deus está neste lugar, neste lugar
Bb                Cm7            Bb/D
Deus está neste lugar, neste lugar
Eb9           Eb/G    Ab9
O Espírito Santo me revela
           Bb4   Bb    Eb9     Ab/Bb
Que Deus está neste lugar

 Eb9               Ab9              Cm
Deus está neste lugar, neste lugar
 Bb9                Cm             Bb/D
Deus está neste lugar, neste lugar
  Eb9        Eb/G      Ab     Fm
O Espírito Santo me revela
         Bb  Ab/Bb  Ab/C  Bb/D
Que Deus está neste lugar

( Eb )

 Eb9   Cm7             Fm
Fica Jesus mais um pouquinho
     Bb      Bb/Ab      Eb/G  Cm  Fm  Bb
Não vai sem antes eu falar
  Eb9   Eb/G      Ab9     Fm
Como Tu És Maravilhoso
       Bb4      Bb          Eb9
Tua presença alegrou este lugar

( Ab/Bb  Bb/D )

 Eb9   Cm7             Fm
Fica Jesus mais um pouquinho
     Bb      Bb/Ab      Eb/G  Cm  Fm  Bb
Não vai sem antes eu falar
  Eb9    Eb/G     Ab9     Fm
Como Tu És Maravilhoso
       Bb4      Bb         Eb  Ab/Bb
Tua presença alegrou este lugar

( Eb )`,
    },
    {
      id: 'bondade-de-deus',
      title: 'Bondade de Deus',
      artist: 'Isaías Saad',
      key: 'G',
      originalKey: 'G',
      bpm: 64,
      category: 'Adoração',
      fontSize: 10.5,
      chordColor: DEFAULT_CHORD_COLOR,
      updatedAt: '2026-12-12',
      content: `[Intro] G  C9  G  C9

[Verso 1]
        G
Te amo, Deus
        C9               G
Tua graça nunca falha
          D/F#    Em7         C9          D
Todos os dias eu estou em Tuas mãos
               Em7          C9
Desde quando me levanto
         G    D/F#   Em7
Até eu me deitar
             C9          D           G
Eu cantarei da bondade de Deus

[Refrão]
C9                            G
És fiel em todo tempo
C9                                 G       D
Em todo tempo Tu és tão, tão bom
C9                                G   D/F#  Em7
Com todo fôlego que tenho
             C9          D           G
Eu cantarei da bondade de Deus`,
    },
    {
      id: 'lugar-secreto',
      title: 'Lugar Secreto',
      artist: 'Gabriela Rocha',
      key: 'C',
      originalKey: 'C',
      bpm: 67,
      category: 'Adoração',
      fontSize: 10.5,
      chordColor: DEFAULT_CHORD_COLOR,
      updatedAt: '2026-12-12',
      content: `[Intro] F7M  Am7  G  Dm7

[Verso 1]
F7M             Am7          G
Tu és tudo o que eu mais quero
F7M             Am7          G
O meu fôlego, Tu és
F7M             Am7          G
Em Teus braços é o meu lugar
F7M             Am7          G
Estou aqui, estou aqui

[Refrão]
             F7M
Quero ir mais fundo
                 Am7
Leva-me mais perto
                   G
Onde eu Te encontro
                  Dm7
No lugar secreto`,
    },
    {
      id: 'grande-e-o-senhor',
      title: 'Grande É o Senhor',
      artist: 'Adhemar de Campos',
      key: 'A',
      originalKey: 'A',
      bpm: 74,
      category: 'Louvor',
      fontSize: 10.5,
      chordColor: DEFAULT_CHORD_COLOR,
      updatedAt: '2026-12-12',
      content: `[Intro] A  D9  A  D9  E4  E

[Verso 1]
A                           D9
Grande é o Senhor e mui digno de louvor
E                              F#m7
Na cidade do nosso Deus, Seu santo monte
A                       Bm7  C#m7  D9   E
Alegria de toda terra

[Refrão]
A                            C#m7
Queremos o Teu nome engrandecer
     D9              C#m7        Bm7      E
E agradecer-Te por Tua obra em nossas vidas`,
    },
    {
      id: 'oceanos',
      title: 'Oceanos (Onde Meus Pés Podem Falhar)',
      artist: 'Ana Nóbrega',
      key: 'D',
      originalKey: 'D',
      bpm: 66,
      category: 'Adoração',
      fontSize: 10.5,
      chordColor: DEFAULT_CHORD_COLOR,
      updatedAt: '2026-12-12',
      content: `[Intro] Bm7  A/C#  D  A  G

[Verso 1]
Bm7                    A/C#     D
Tua voz me chama sobre as águas
        A                     G
Onde os meus pés podem falhar
Bm7                    A/C#     D
E ali Te encontro no mistério
        A                G
Em meio ao mar, confiarei

[Refrão]
G         D        A
Ao Teu nome clamarei
G             D         A
E além das ondas olharei`,
    },
  ];

  function readLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeLS(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignora erro de quota
    }
  }

  function slugify(str) {
    return (str || 'cifra')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  function generateUniqueId(title) {
    const slug = slugify(title).slice(0, 36) || 'cifra';
    const ts = Date.now().toString(36);
    const rnd = Math.random().toString(36).slice(2, 6);
    return `${slug}-${ts}-${rnd}`;
  }

  function normalizeRecurrentChords(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const clean = String(item ?? '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }

  function normalizeSong(raw) {
    return {
      id: String(raw.id || generateUniqueId(raw.title)),
      title: String(raw.title ?? '').trim() || 'Sem Título',
      artist: String(raw.artist ?? '').trim(),
      key: String(raw.key ?? 'C').trim() || 'C',
      originalKey: String(raw.originalKey || raw.key || 'C').trim() || 'C',
      bpm: raw.bpm ? Number(raw.bpm) : null,
      category: String(raw.category || 'Geral').trim(),
      fontSize: Number(raw.fontSize) || 10.5,
      chordColor: raw.chordColor || DEFAULT_CHORD_COLOR,
      content: String(raw.content ?? ''),
      acordesRecorrentes: normalizeRecurrentChords(raw.acordesRecorrentes),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
  }

  class CifraStore {
    constructor() {
      this._initialized = false;
      this._dirHandle = null;
    }

    async init() {
      if (this._initialized) return true;
      await this._ensureSongsSeeded();
      this._initialized = true;
      return true;
    }

    async _fetchInitialCatalog() {
      try {
        const res = await fetch('data/cifras.json', { cache: 'no-cache' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        return Array.isArray(json.songs) ? json.songs : FALLBACK_SONGS;
      } catch {
        return FALLBACK_SONGS.map((s) => ({ ...s }));
      }
    }

    async _ensureSongsSeeded() {
      const existing = readLS(STORAGE_KEYS.SONGS, null);
      if (Array.isArray(existing)) {
        // Atualiza cor padrão antiga (#E07000 / #6366F1) para o novo azul ciano (#0284C7) mantendo cores personalizadas
        let changed = false;
        const migrated = existing.map((s) => {
          if (LEGACY_DEFAULT_COLORS.has(s.chordColor)) {
            changed = true;
            return { ...s, chordColor: DEFAULT_CHORD_COLOR };
          }
          return s;
        });
        if (changed) writeLS(STORAGE_KEYS.SONGS, migrated);

        const draft = readLS(STORAGE_KEYS.EDITOR_DRAFT, null);
        if (draft && LEGACY_DEFAULT_COLORS.has(draft.chordColor)) {
          writeLS(STORAGE_KEYS.EDITOR_DRAFT, { ...draft, chordColor: DEFAULT_CHORD_COLOR });
        }
        const settings = readLS(STORAGE_KEYS.SETTINGS, null);
        if (settings && LEGACY_DEFAULT_COLORS.has(settings.chordColor)) {
          writeLS(STORAGE_KEYS.SETTINGS, { ...settings, chordColor: DEFAULT_CHORD_COLOR });
        }
        return migrated;
      }

      // Carrega o catálogo base e mescla eventuais músicas criadas em versão anterior do localStorage
      const seed = (await this._fetchInitialCatalog()).map((s) =>
        normalizeSong({
          ...s,
          chordColor: LEGACY_DEFAULT_COLORS.has(s.chordColor) ? DEFAULT_CHORD_COLOR : s.chordColor || DEFAULT_CHORD_COLOR,
        })
      );

      const map = new Map(seed.map((s) => [s.id, s]));
      const legacyCustom = readLS('cifra_clara_songs_v3', []);
      if (Array.isArray(legacyCustom)) {
        legacyCustom.forEach((s) => {
          const norm = normalizeSong({
            ...s,
            chordColor: LEGACY_DEFAULT_COLORS.has(s.chordColor) ? DEFAULT_CHORD_COLOR : s.chordColor || DEFAULT_CHORD_COLOR,
          });
          map.set(norm.id, norm);
        });
      }

      const initialSongs = Array.from(map.values());
      writeLS(STORAGE_KEYS.SONGS, initialSongs);

      // Migra favoritos, tons preferidos e setlists anteriores se existirem
      if (localStorage.getItem(STORAGE_KEYS.FAVORITES) === null) {
        const legacyFavs = readLS('cifra_clara_favorites_v3', null);
        if (Array.isArray(legacyFavs)) writeLS(STORAGE_KEYS.FAVORITES, legacyFavs);
      }
      if (localStorage.getItem(STORAGE_KEYS.PREFERRED_KEYS) === null) {
        const legacyKeys = readLS('cifra_clara_preferred_keys_v3', null);
        if (legacyKeys) writeLS(STORAGE_KEYS.PREFERRED_KEYS, legacyKeys);
      }
      if (localStorage.getItem(STORAGE_KEYS.SETLISTS) === null) {
        const legacySetlists = readLS('cifra_clara_setlists_v3', null);
        if (Array.isArray(legacySetlists)) writeLS(STORAGE_KEYS.SETLISTS, legacySetlists);
      }

      return initialSongs;
    }

    _readAllRawSongs() {
      const list = readLS(STORAGE_KEYS.SONGS, []);
      return Array.isArray(list) ? list : [];
    }

    async listSongs(filters = {}) {
      await this.init();
      const rawSongs = this._readAllRawSongs();
      const favorites = new Set(readLS(STORAGE_KEYS.FAVORITES, []));
      const prefKeys = readLS(STORAGE_KEYS.PREFERRED_KEYS, {});

      let list = rawSongs.map((s) => ({
        ...s,
        acordesRecorrentes: normalizeRecurrentChords(s.acordesRecorrentes),
        isFavorite: favorites.has(s.id),
        preferredKey: prefKeys[s.id] || null,
      }));

      if (filters.query && filters.query.trim()) {
        const q = filters.query.trim().toLowerCase();
        list = list.filter(
          (s) =>
            (s.title || '').toLowerCase().includes(q) ||
            (s.artist || '').toLowerCase().includes(q) ||
            (s.key || '').toLowerCase().includes(q) ||
            (s.originalKey || '').toLowerCase().includes(q) ||
            (s.preferredKey || '').toLowerCase().includes(q) ||
            (s.category || '').toLowerCase().includes(q) ||
            (s.content || '').toLowerCase().includes(q)
        );
      }

      if (filters.artist && filters.artist !== 'all') {
        list = list.filter((s) => (s.artist || '').toLowerCase() === filters.artist.toLowerCase());
      }

      if (filters.key && filters.key !== 'all') {
        list = list.filter((s) => (s.preferredKey || s.key || '').toLowerCase() === filters.key.toLowerCase());
      }

      if (filters.onlyFavorites) {
        list = list.filter((s) => s.isFavorite);
      }

      const sortBy = filters.sort || 'recent';
      if (sortBy === 'title') {
        list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'pt-BR'));
      } else if (sortBy === 'artist') {
        list.sort((a, b) => (a.artist || '').localeCompare(b.artist || '', 'pt-BR'));
      } else {
        list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      }

      return list;
    }

    async getSong(id) {
      if (!id) return null;
      const songs = await this.listSongs();
      return songs.find((s) => s.id === id) || null;
    }

    /**
     * Salva cifra diretamente no localStorage.
     * Se o ID já existir no catálogo, atualiza o registro existente; caso contrário, cria novo item.
     */
    async saveSong(songData) {
      await this.init();
      const songs = this._readAllRawSongs();
      const nowIso = new Date().toISOString();

      const existingIdx = songData.id ? songs.findIndex((s) => s.id === songData.id) : -1;
      const isUpdate = existingIdx >= 0;
      const id = isUpdate ? songs[existingIdx].id : generateUniqueId(songData.title);
      const prev = isUpdate ? songs[existingIdx] : {};

      const record = {
        id,
        title: String(songData.title ?? '').trim() || 'Sem Título',
        artist: String(songData.artist ?? '').trim(),
        key: String(songData.key ?? 'C').trim() || 'C',
        originalKey: String(songData.originalKey || prev.originalKey || songData.key || 'C').trim() || 'C',
        bpm: songData.bpm !== undefined ? (Number(songData.bpm) || null) : (prev.bpm || null),
        category: String(songData.category || prev.category || 'Geral').trim(),
        fontSize: Number(songData.fontSize) || 10.5,
        chordColor: songData.chordColor || DEFAULT_CHORD_COLOR,
        content: String(songData.content ?? ''),
        acordesRecorrentes:
          songData.acordesRecorrentes !== undefined
            ? normalizeRecurrentChords(songData.acordesRecorrentes)
            : normalizeRecurrentChords(prev.acordesRecorrentes),
        updatedAt: nowIso,
      };

      if (isUpdate) {
        songs[existingIdx] = record;
      } else {
        songs.unshift(record);
      }

      writeLS(STORAGE_KEYS.SONGS, songs);
      const saved = await this.getSong(id);
      return { ...saved, _isUpdate: isUpdate };
    }

    /**
     * Duplica uma cifra existente (por ID ou objeto do editor), gera novo ID único,
     * adiciona " (Cópia)" ao título, salva imediatamente no localStorage e retorna a cópia.
     */
    async duplicateSong(songOrId) {
      await this.init();
      const source = typeof songOrId === 'string' ? await this.getSong(songOrId) : songOrId;
      if (!source) return null;

      const baseTitle = String(source.title ?? '').trim() || 'Sem Título';
      const copyTitle = `${baseTitle} (Cópia)`;
      const newId = generateUniqueId(copyTitle);
      const nowIso = new Date().toISOString();

      const cloned = {
        id: newId,
        title: copyTitle,
        artist: String(source.artist ?? '').trim(),
        key: String(source.key ?? 'C').trim() || 'C',
        originalKey: String(source.originalKey || source.key || 'C').trim() || 'C',
        bpm: source.bpm ? Number(source.bpm) : null,
        category: String(source.category || 'Geral').trim(),
        fontSize: Number(source.fontSize) || 10.5,
        chordColor: source.chordColor || DEFAULT_CHORD_COLOR,
        content: String(source.content ?? ''),
        acordesRecorrentes: normalizeRecurrentChords(source.acordesRecorrentes),
        updatedAt: nowIso,
      };

      const songs = this._readAllRawSongs();
      songs.unshift(cloned);
      writeLS(STORAGE_KEYS.SONGS, songs);

      // Atualiza o rascunho ativo do editor com a cópia recém-criada (lista independente)
      await this.saveEditorDraft({
        id: cloned.id,
        title: cloned.title,
        artist: cloned.artist,
        key: cloned.key,
        fontSize: cloned.fontSize,
        chordColor: cloned.chordColor,
        content: cloned.content,
        acordesRecorrentes: [...cloned.acordesRecorrentes],
      });

      return this.getSong(cloned.id);
    }

    /**
     * Persiste a lista de acordes recorrentes diretamente no registro da música no localStorage.
     */
    async updateSongRecurrentChords(songId, chordsList) {
      await this.init();
      const normalized = normalizeRecurrentChords(chordsList);
      if (!songId) return normalized;
      const songs = this._readAllRawSongs();
      const idx = songs.findIndex((s) => s.id === songId);
      if (idx >= 0) {
        songs[idx] = {
          ...songs[idx],
          acordesRecorrentes: normalized,
        };
        writeLS(STORAGE_KEYS.SONGS, songs);
      }
      return normalized;
    }

    /**
     * Importa uma única cifra recebida via link/QR Code (#sync=).
     * Atualiza se o mesmo ID já existir no localStorage; caso contrário, cria uma nova entrada
     * preservando o ID original (se fornecido) para sincronizações futuras.
     */
    async importSyncedSong(songData) {
      await this.init();
      const songs = this._readAllRawSongs();
      const nowIso = new Date().toISOString();
      const incomingId = songData.id ? String(songData.id).trim() : null;
      const existingIdx = incomingId ? songs.findIndex((s) => s.id === incomingId) : -1;
      const id = incomingId || generateUniqueId(songData.title);

      const record = {
        id,
        title: String(songData.title ?? '').trim() || 'Sem Título',
        artist: String(songData.artist ?? '').trim(),
        key: String(songData.key ?? 'C').trim() || 'C',
        originalKey: String(songData.originalKey || songData.key || 'C').trim() || 'C',
        bpm: songData.bpm ? Number(songData.bpm) : null,
        category: String(songData.category || 'Geral').trim(),
        fontSize: Number(songData.fontSize) || 10.5,
        chordColor: songData.chordColor || DEFAULT_CHORD_COLOR,
        content: String(songData.content ?? ''),
        acordesRecorrentes: normalizeRecurrentChords(
          songData.acordesRecorrentes !== undefined
            ? songData.acordesRecorrentes
            : existingIdx >= 0
              ? songs[existingIdx].acordesRecorrentes
              : []
        ),
        updatedAt: nowIso,
      };

      if (existingIdx >= 0) {
        songs[existingIdx] = record;
      } else {
        songs.unshift(record);
      }

      writeLS(STORAGE_KEYS.SONGS, songs);
      await this.saveEditorDraft({
        id: record.id,
        title: record.title,
        artist: record.artist,
        key: record.key,
        fontSize: record.fontSize,
        chordColor: record.chordColor,
        content: record.content,
        acordesRecorrentes: [...record.acordesRecorrentes],
      });

      return this.getSong(record.id);
    }

    /**
     * Mescla um pacote completo de catálogo recebido via link/QR Code (#sync=).
     * Atualiza cifras com o mesmo ID e adiciona novas, sem apagar cifras criadas localmente no aparelho.
     */
    async importSyncedCatalog(incomingSongs) {
      await this.init();
      if (!Array.isArray(incomingSongs)) {
        return { count: 0, added: 0, updated: 0 };
      }

      const songs = this._readAllRawSongs();
      const nowIso = new Date().toISOString();
      let added = 0;
      let updated = 0;

      for (const raw of incomingSongs) {
        if (!raw || typeof raw !== 'object') continue;
        const id = raw.id ? String(raw.id).trim() : generateUniqueId(raw.title);
        const existingIdx = songs.findIndex((s) => s.id === id);
        const record = {
          id,
          title: String(raw.title ?? '').trim() || 'Sem Título',
          artist: String(raw.artist ?? '').trim(),
          key: String(raw.key ?? 'C').trim() || 'C',
          originalKey: String(raw.originalKey || raw.key || 'C').trim() || 'C',
          bpm: raw.bpm ? Number(raw.bpm) : null,
          category: String(raw.category || 'Geral').trim(),
          fontSize: Number(raw.fontSize) || 10.5,
          chordColor: raw.chordColor || DEFAULT_CHORD_COLOR,
          content: String(raw.content ?? ''),
          acordesRecorrentes: normalizeRecurrentChords(
            raw.acordesRecorrentes !== undefined
              ? raw.acordesRecorrentes
              : existingIdx >= 0
                ? songs[existingIdx].acordesRecorrentes
                : []
          ),
          updatedAt: raw.updatedAt || nowIso,
        };

        if (existingIdx >= 0) {
          songs[existingIdx] = record;
          updated++;
        } else {
          songs.push(record);
          added++;
        }
      }

      writeLS(STORAGE_KEYS.SONGS, songs);
      return { count: added + updated, added, updated };
    }

    async deleteSong(id) {
      await this.init();
      const songs = this._readAllRawSongs().filter((s) => s.id !== id);
      writeLS(STORAGE_KEYS.SONGS, songs);

      const favs = readLS(STORAGE_KEYS.FAVORITES, []).filter((f) => f !== id);
      writeLS(STORAGE_KEYS.FAVORITES, favs);

      const prefKeys = readLS(STORAGE_KEYS.PREFERRED_KEYS, {});
      if (prefKeys[id]) {
        delete prefKeys[id];
        writeLS(STORAGE_KEYS.PREFERRED_KEYS, prefKeys);
      }

      const setlists = readLS(STORAGE_KEYS.SETLISTS, []).map((sl) => ({
        ...sl,
        songIds: (sl.songIds || []).filter((sid) => sid !== id),
      }));
      writeLS(STORAGE_KEYS.SETLISTS, setlists);
      return true;
    }

    async listArtists() {
      const songs = await this.listSongs({ sort: 'artist' });
      const map = new Map();
      songs.forEach((s) => {
        const name = (s.artist || 'Sem Artista').trim();
        if (!map.has(name)) {
          map.set(name, { name, count: 0, songs: [] });
        }
        const entry = map.get(name);
        entry.count++;
        entry.songs.push(s);
      });
      return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    }

    async listFavorites() {
      return this.listSongs({ onlyFavorites: true, sort: 'title' });
    }

    async toggleFavorite(songId) {
      const favs = new Set(readLS(STORAGE_KEYS.FAVORITES, []));
      let isFav;
      if (favs.has(songId)) {
        favs.delete(songId);
        isFav = false;
      } else {
        favs.add(songId);
        isFav = true;
      }
      writeLS(STORAGE_KEYS.FAVORITES, Array.from(favs));
      return isFav;
    }

    async getPreferredKey(songId) {
      const prefKeys = readLS(STORAGE_KEYS.PREFERRED_KEYS, {});
      return prefKeys[songId] || null;
    }

    async setPreferredKey(songId, key) {
      const prefKeys = readLS(STORAGE_KEYS.PREFERRED_KEYS, {});
      if (!key) {
        delete prefKeys[songId];
      } else {
        prefKeys[songId] = key;
      }
      writeLS(STORAGE_KEYS.PREFERRED_KEYS, prefKeys);
      return key;
    }

    async listSetlists() {
      const saved = readLS(STORAGE_KEYS.SETLISTS, null);
      if (saved === null) {
        const seed = [
          {
            id: 'setlist-repertorio-principal',
            name: 'Repertório Domingo',
            description: 'Ordem sugerida de louvor e adoração',
            songIds: ['fica-jesus-medley', 'bondade-de-deus', 'lugar-secreto'],
            updatedAt: new Date().toISOString().slice(0, 10),
          },
        ];
        writeLS(STORAGE_KEYS.SETLISTS, seed);
        return seed;
      }
      return saved;
    }

    async getSetlist(id) {
      const list = await this.listSetlists();
      return list.find((s) => s.id === id) || null;
    }

    async saveSetlist(data) {
      const list = await this.listSetlists();
      const now = new Date().toISOString().slice(0, 10);
      const id = data.id || `setlist-${Date.now().toString(36)}`;
      const record = {
        id,
        name: (data.name || 'Novo Setlist').trim(),
        description: (data.description || '').trim(),
        songIds: Array.isArray(data.songIds) ? data.songIds : [],
        updatedAt: now,
      };
      const idx = list.findIndex((s) => s.id === id);
      if (idx >= 0) {
        list[idx] = record;
      } else {
        list.unshift(record);
      }
      writeLS(STORAGE_KEYS.SETLISTS, list);
      return record;
    }

    async deleteSetlist(id) {
      const list = (await this.listSetlists()).filter((s) => s.id !== id);
      writeLS(STORAGE_KEYS.SETLISTS, list);
      return true;
    }

    async addSongToSetlist(setlistId, songId) {
      const list = await this.listSetlists();
      const target = list.find((s) => s.id === setlistId);
      if (!target) return null;
      if (!target.songIds.includes(songId)) {
        target.songIds.push(songId);
        target.updatedAt = new Date().toISOString().slice(0, 10);
        writeLS(STORAGE_KEYS.SETLISTS, list);
      }
      return target;
    }

    async removeSongFromSetlist(setlistId, songId) {
      const list = await this.listSetlists();
      const target = list.find((s) => s.id === setlistId);
      if (!target) return null;
      target.songIds = target.songIds.filter((id) => id !== songId);
      target.updatedAt = new Date().toISOString().slice(0, 10);
      writeLS(STORAGE_KEYS.SETLISTS, list);
      return target;
    }

    async reorderSetlistSongs(setlistId, songIds) {
      const list = await this.listSetlists();
      const target = list.find((s) => s.id === setlistId);
      if (!target) return null;
      target.songIds = [...songIds];
      target.updatedAt = new Date().toISOString().slice(0, 10);
      writeLS(STORAGE_KEYS.SETLISTS, list);
      return target;
    }

    async getEditorDraft() {
      await this.init();
      const draft = readLS(STORAGE_KEYS.EDITOR_DRAFT, null);
      if (draft) {
        return {
          ...draft,
          acordesRecorrentes: normalizeRecurrentChords(draft.acordesRecorrentes),
        };
      }
      const songs = this._readAllRawSongs();
      const first = songs[0];
      if (first) {
        return {
          id: first.id,
          title: first.title,
          artist: first.artist,
          key: first.key,
          fontSize: first.fontSize || 10.5,
          chordColor: first.chordColor || DEFAULT_CHORD_COLOR,
          content: first.content,
          acordesRecorrentes: normalizeRecurrentChords(first.acordesRecorrentes),
        };
      }
      return {
        id: null,
        title: '',
        artist: '',
        key: 'C',
        fontSize: 10.5,
        chordColor: DEFAULT_CHORD_COLOR,
        content: '',
        acordesRecorrentes: [],
      };
    }

    async saveEditorDraft(draft) {
      writeLS(STORAGE_KEYS.EDITOR_DRAFT, draft);
      return draft;
    }

    async getSettings() {
      return { ...DEFAULT_SETTINGS, ...readLS(STORAGE_KEYS.SETTINGS, {}) };
    }

    async saveSettings(partial) {
      const merged = { ...(await this.getSettings()), ...partial };
      writeLS(STORAGE_KEYS.SETTINGS, merged);
      return merged;
    }

    // Integração opcional com pasta local (File System Access API) apenas para salvar PDFs em pdf/
    async getLocalDirectory(interactive = false, forcePick = false) {
      if (!global.showDirectoryPicker) return null;
      const kv = (mode, fn) =>
        new Promise((res, rej) => {
          const openReq = indexedDB.open('cifraJam', 1);
          openReq.onupgradeneeded = () => {
            if (!openReq.result.objectStoreNames.contains('kv')) {
              openReq.result.createObjectStore('kv');
            }
          };
          openReq.onerror = () => rej(openReq.error);
          openReq.onsuccess = () => {
            const req = fn(openReq.result.transaction('kv', mode).objectStore('kv'));
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
          };
        });

      try {
        if (!this._dirHandle && !forcePick) {
          this._dirHandle = await kv('readonly', (s) => s.get('dir'));
        }
        if (this._dirHandle && !forcePick) {
          let perm = await this._dirHandle.queryPermission({ mode: 'readwrite' });
          if (perm !== 'granted' && interactive) {
            perm = await this._dirHandle.requestPermission({ mode: 'readwrite' });
          }
          if (perm === 'granted') return this._dirHandle;
        }
        if (!interactive) return null;
        this._dirHandle = await global.showDirectoryPicker({ mode: 'readwrite' });
        await kv('readwrite', (s) => s.put(this._dirHandle, 'dir'));
        return this._dirHandle;
      } catch {
        return null;
      }
    }
  }

  global.DEFAULT_CHORD_COLOR = DEFAULT_CHORD_COLOR;
  global.CifraStore = CifraStore;
  global.store = new CifraStore();
})(window);
