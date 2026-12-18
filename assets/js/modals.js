/**
 * modals.js — Modais de domínio do Cifra JAM
 * Catálogo de Cifras (com Duplicar), Setlists, Dicionário de Acordes (SVG) e Opções da Cifra.
 */

(function (global) {
  'use strict';

  const { icon, escapeHtml, showToast, openModal, confirmDialog } = global.ModalUtils;
  const DEFAULT_COLOR = global.DEFAULT_CHORD_COLOR || '#0284C7';

  // =========================================================================
  // DICIONÁRIO DE ACORDES PARA TECLADO / PIANO (2 OITAVAS — SVG)
  // =========================================================================
  const NOTES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const NOTES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const FLAT_PREF_ROOTS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb']);

  const DEFAULT_PIANO_CHORDS = [
    'C', 'Cm', 'Cm7', 'C7M', 'C9', 'C/G',
    'D', 'Dm', 'Dm7', 'Dm7(9)', 'D/F#',
    'Eb', 'Eb9', 'Eb/G',
    'E', 'Em', 'Em7', 'Em7(b5)',
    'F', 'Fm', 'Fm6/Ab', 'F7M', 'F/A', 'F#m7',
    'G', 'Gm', 'Gm/Bb', 'G7', 'G4', 'G/B',
    'Ab', 'Ab7M', 'Ab9', 'Ab/C',
    'A', 'Am', 'Am7', 'A/C#',
    'Bb', 'Bb4', 'Bb/D', 'B', 'Bm7',
  ];

  function pianoNoteIndex(note) {
    let idx = NOTES_SHARP.indexOf(note);
    if (idx === -1) idx = NOTES_FLAT.indexOf(note);
    return idx;
  }

  /**
   * Resolve qualquer cifra em notas e teclas de um teclado de 2 oitavas (0..23: C1..B2).
   * Para baixos invertidos (ex: C/G, D/F#, Fm6/Ab), destaca o baixo na 1ª oitava (mão esquerda).
   */
  function resolvePianoChord(chordName) {
    const raw = String(chordName || '').trim();
    const slashParts = raw.split('/');
    let mainPart = raw;
    let bassNote = null;

    // Detecta baixo invertido apenas quando a parte após "/" for uma nota musical (A-G com opcional #/b)
    if (slashParts.length === 2 && /^[A-G](#|b)?$/.test(slashParts[1])) {
      mainPart = slashParts[0];
      bassNote = slashParts[1];
    }

    const rootMatch = mainPart.match(/^([A-G](#|b)?)(.*)$/);
    if (!rootMatch) return null;

    const root = rootMatch[1];
    const body = rootMatch[3] || '';
    const rootIdx = pianoNoteIndex(root);
    if (rootIdx === -1) return null;

    const bassIdx = bassNote ? pianoNoteIndex(bassNote) : -1;
    const useFlats =
      root.includes('b') ||
      (bassNote && bassNote.includes('b')) ||
      FLAT_PREF_ROOTS.has(root) ||
      (/^m(?!aj)/i.test(body) && ['D', 'G', 'C', 'F', 'Bb', 'Eb'].includes(root)) ||
      (!root.includes('#') && /b5|b9|dim|°|º/i.test(body));
    const noteNames = useFlats ? NOTES_FLAT : NOTES_SHARP;

    const isDim = /dim|°|º/i.test(body);
    const isAug = /aug/i.test(body) || (/\+/.test(body) && !/7\+/.test(body));
    const isSus2 = /sus2/i.test(body);
    const isSus4 = /sus4|sus(?!2)/i.test(body) || (/(?:^|[^\d])4(?:[^\d]|$)/.test(body) && !/7/.test(body));
    const isPower5 = /^5$/.test(body);
    const isMinor = !isDim && /^m(?!aj)/i.test(body);

    let intervals;
    if (isDim) {
      intervals = /7/.test(body) ? [0, 3, 6, 9] : [0, 3, 6];
    } else if (isAug) {
      intervals = [0, 4, 8];
    } else if (isSus2) {
      intervals = [0, 2, 7];
    } else if (isSus4) {
      intervals = [0, 5, 7];
    } else if (isPower5) {
      intervals = [0, 7];
    } else if (isMinor) {
      intervals = [0, 3, 7];
    } else {
      intervals = [0, 4, 7];
    }

    const addInterval = (iv) => {
      if (!intervals.includes(iv)) intervals.push(iv);
    };

    if (/b5|-5/i.test(body)) {
      intervals = intervals.map((x) => (x === 7 ? 6 : x));
      if (!intervals.includes(6)) addInterval(6);
    }
    if (/#5|\+5/i.test(body)) {
      intervals = intervals.map((x) => (x === 7 ? 8 : x));
      if (!intervals.includes(8)) addInterval(8);
    }
    if (/4/.test(body) && /7/.test(body)) {
      intervals = intervals.map((x) => (x === 4 ? 5 : x));
    }

    if (/6/.test(body)) addInterval(9);

    if (/7M|maj7|7\+/i.test(body)) {
      addInterval(11);
    } else if (/7/.test(body) && !isDim) {
      addInterval(10);
    }

    if (/b9|-9/i.test(body)) {
      addInterval(13);
    } else if (/#9|\+9/i.test(body)) {
      addInterval(15);
    } else if (/add9|9/.test(body)) {
      addInterval(14);
    }

    if (/#11|\+11/i.test(body)) {
      addInterval(18);
    } else if (/11/.test(body)) {
      if (!intervals.includes(10) && !intervals.includes(11)) addInterval(10);
      addInterval(17);
    }

    if (/13/.test(body)) {
      if (!intervals.includes(10) && !intervals.includes(11)) addInterval(10);
      addInterval(21);
    }

    intervals.sort((a, b) => a - b);

    // Mapeia as notas para as 24 teclas (0..23 = 2 oitavas de C a B)
    let bassKey = null;
    let chordKeys = [];

    if (bassIdx >= 0 && bassIdx !== rootIdx) {
      // Mão esquerda: baixo invertido na 1ª oitava (0..11)
      bassKey = bassIdx;
      // Mão direita: acorde posicionado acima do baixo dentro das 2 oitavas
      let baseOctaveRoot = rootIdx;
      if (baseOctaveRoot <= bassKey) baseOctaveRoot += 12;
      chordKeys = intervals.map((iv) => {
        let k = baseOctaveRoot + iv;
        while (k >= 24) k -= 12;
        if (k === bassKey && k + 12 < 24) k += 12;
        return k;
      });
    } else {
      chordKeys = intervals.map((iv) => {
        let k = rootIdx + iv;
        while (k >= 24) k -= 12;
        return k;
      });
    }

    chordKeys = Array.from(new Set(chordKeys)).sort((a, b) => a - b);

    // Nomes das notas em ordem harmônica do acorde
    const chordNoteLabels = [];
    const seenPitch = new Set();
    for (const iv of intervals) {
      const pitch = (rootIdx + iv) % 12;
      if (!seenPitch.has(pitch)) {
        seenPitch.add(pitch);
        chordNoteLabels.push(noteNames[pitch]);
      }
    }

    return {
      bassKey,
      bassLabel: bassKey !== null ? bassNote : null,
      chordKeys,
      chordNoteLabels,
    };
  }

  function renderPianoChordCardInner(chordName) {
    const resolved = resolvePianoChord(chordName);
    if (!resolved) {
      return `<div style="height:80px;display:flex;align-items:center;justify-content:center;font-size:0.72rem;color:var(--text-subtle)">Acorde livre (${escapeHtml(chordName)})</div>`;
    }

    const { bassKey, bassLabel, chordKeys, chordNoteLabels } = resolved;
    const chordSet = new Set(chordKeys);

    // 14 teclas brancas (2 oitavas: C D E F G A B x 2)
    const WHITE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
    const BLACK_AFTER_WHITE = { 0: 1, 1: 3, 3: 6, 4: 8, 5: 10 }; // índice branco na oitava -> semitom preto
    const kw = 20;
    const kh = 78;
    const bw = 12;
    const bh = 48;
    const totalW = kw * 14;

    let whiteSvg = '';
    let blackSvg = '';

    for (let oct = 0; oct < 2; oct++) {
      for (let wi = 0; wi < 7; wi++) {
        const whiteIdx = oct * 7 + wi;
        const x = whiteIdx * kw;
        const semi = oct * 12 + WHITE_SEMITONES[wi];
        const isBass = bassKey === semi;
        const isChord = chordSet.has(semi);

        let fill = '#ffffff';
        if (isBass) fill = '#0f172a';
        else if (isChord) fill = '#0284c7';

        whiteSvg += `<rect x="${x}" y="0" width="${kw}" height="${kh}" rx="2" fill="${fill}" stroke="#cbd5e1" stroke-width="1"/>`;

        if (isBass || isChord) {
          const dotFill = isBass ? '#38bdf8' : '#ffffff';
          whiteSvg += `<circle cx="${x + kw / 2}" cy="${kh - 12}" r="4.2" fill="${dotFill}"/>`;
        } else if (wi === 0) {
          // Marcador sutil de Dó (C) para orientação visual no teclado
          whiteSvg += `<text x="${x + kw / 2}" y="${kh - 6}" text-anchor="middle" font-size="8" font-weight="600" fill="#94a3b8">C</text>`;
        }

        if (BLACK_AFTER_WHITE[wi] !== undefined) {
          const bSemi = oct * 12 + BLACK_AFTER_WHITE[wi];
          const bx = x + kw - bw / 2;
          const bIsBass = bassKey === bSemi;
          const bIsChord = chordSet.has(bSemi);

          let bFill = '#1e293b';
          let bStroke = '#0f172a';
          if (bIsBass) {
            bFill = '#0f172a';
            bStroke = '#38bdf8';
          } else if (bIsChord) {
            bFill = '#06b6d4';
            bStroke = '#0284c7';
          }

          blackSvg += `<rect x="${bx}" y="0" width="${bw}" height="${bh}" rx="2" fill="${bFill}" stroke="${bStroke}" stroke-width="${bIsBass || bIsChord ? '1.4' : '0.8'}"/>`;
          if (bIsBass || bIsChord) {
            const bDotFill = bIsBass ? '#38bdf8' : '#ffffff';
            blackSvg += `<circle cx="${bx + bw / 2}" cy="${bh - 9}" r="3.2" fill="${bDotFill}"/>`;
          }
        }
      }
    }

    const svg = `<svg viewBox="0 0 ${totalW} ${kh}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Teclado do acorde ${escapeHtml(chordName)}">${whiteSvg}${blackSvg}</svg>`;

    const notesHtml = bassLabel
      ? `<span class="bass-tag">Baixo: ${escapeHtml(bassLabel)}</span> | ${escapeHtml(chordNoteLabels.join(' · '))}`
      : escapeHtml(chordNoteLabels.join(' · '));

    return `
      <div class="piano-svg-wrap">${svg}</div>
      <div class="piano-notes-caption">${notesHtml}</div>
    `;
  }

  /**
   * Modal: Catálogo de Cifras Salvas (com Carregar, Palco, Duplicar e Remover)
   */
  async function openCatalogModal(currentDraft, callbacks = {}) {
    const songs = await global.store.listSongs({ sort: 'recent' });

    const buildListHtml = (list) => {
      if (!list.length) {
        return `<p style="text-align:center;font-size:0.8rem;color:var(--text-subtle);padding:1.5rem 0">Nenhuma cifra salva no catálogo ainda.</p>`;
      }
      return list
        .map(
          (song) => `
        <div class="modal-list-item">
          <button type="button" data-load-editor="${escapeHtml(song.id)}" style="flex:1;min-width:0;text-align:left;border:0;background:transparent;padding:0">
            <div style="font-size:0.82rem;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(song.title)}</div>
            <div style="font-size:0.72rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
              ${escapeHtml(song.artist || 'Sem artista')} • Tom: <strong style="color:var(--brand-text)">${escapeHtml(song.preferredKey || song.key || '-')}</strong>
            </div>
          </button>
          <div style="display:flex;align-items:center;gap:0.3rem;flex-shrink:0">
            <button type="button" class="btn btn-soft btn-sm" data-duplicate-song="${escapeHtml(song.id)}" title="Duplicar esta cifra">
              ${icon('copy', 13)}
              <span>Duplicar</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-open-stage="${escapeHtml(song.id)}" title="Abrir no Modo Tocar">Tocar</button>
            <button type="button" class="icon-btn btn-delete-subtle" style="height:30px;min-width:30px" data-delete-song="${escapeHtml(song.id)}" title="Excluir cifra" aria-label="Excluir cifra">
              ${icon('trash', 14)}
            </button>
          </div>
        </div>`
        )
        .join('');
    };

    openModal({
      title: 'Catálogo de Cifras',
      subtitle: 'Todas as cifras são salvas automaticamente no localStorage do navegador',
      iconName: 'library',
      large: true,
      bodyHtml: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.85rem;border-radius:12px;background:var(--brand-50);border:1px solid var(--brand-200)">
          <div style="min-width:0">
            <div style="font-size:0.82rem;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(currentDraft?.title || 'Nova cifra sem título')}</div>
            <div style="font-size:0.72rem;color:var(--text-muted)">${currentDraft?.id ? 'Atualizar cifra atual ou criar uma cópia independente' : 'Salvar versão atual como nova entrada no Catálogo'}</div>
          </div>
          <div style="display:flex;align-items:center;gap:0.4rem;flex-shrink:0">
            <button type="button" class="btn btn-primary btn-sm" id="modalBtnSaveCurrent">
              ${icon('save', 14)}
              <span>${currentDraft?.id ? 'Atualizar no Catálogo' : 'Salvar no Catálogo'}</span>
            </button>
          </div>
        </div>

        <div>
          <div id="modalSongsHeader" style="font-size:0.68rem;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-subtle);margin-bottom:0.45rem">Cifras Salvas (${songs.length})</div>
          <div class="modal-list" id="modalSongsList">${buildListHtml(songs)}</div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-soft" id="modalBtnSyncCatalogQr" style="margin-right:auto">
          ${icon('qrCode', 15)}
          <span>Sincronizar Catálogo via QR Code</span>
        </button>
        <button type="button" class="btn btn-secondary" data-modal-close>Fechar</button>
      `,
      onMount(dialog, close) {
        const listEl = dialog.querySelector('#modalSongsList');

        const bindRows = () => {
          listEl.querySelectorAll('[data-load-editor]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const song = await global.store.getSong(btn.dataset.loadEditor);
              if (song && callbacks.onLoadEditor) {
                callbacks.onLoadEditor(song);
                close();
              }
            });
          });

          listEl.querySelectorAll('[data-duplicate-song]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const copy = await global.store.duplicateSong(btn.dataset.duplicateSong);
              if (copy) {
                if (callbacks.onDuplicated) callbacks.onDuplicated(copy);
                if (callbacks.onChanged) callbacks.onChanged();
                close();
                showToast(`Cópia criada: "${copy.title}"`, 'success');
              }
            });
          });

          listEl.querySelectorAll('[data-open-stage]').forEach((btn) => {
            btn.addEventListener('click', () => {
              if (callbacks.onOpenStage) {
                callbacks.onOpenStage(btn.dataset.openStage);
                close();
              }
            });
          });

          listEl.querySelectorAll('[data-delete-song]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const id = btn.dataset.deleteSong;
              const song = await global.store.getSong(id);
              const songName = song?.title || 'esta cifra';
              const ok = await confirmDialog({
                title: 'Excluir cifra',
                message: `Tem certeza que deseja excluir '${songName}'? Essa ação não pode ser desfeita.`,
                cancelLabel: 'Cancelar',
                confirmLabel: 'Sim, excluir',
                danger: true,
              });
              if (!ok) {
                openCatalogModal(currentDraft, callbacks);
                return;
              }
              await global.store.deleteSong(id);
              const nextDraft = currentDraft?.id === id ? null : currentDraft;
              if (callbacks.onDeleted) callbacks.onDeleted(id);
              showToast(`"${songName}" excluída do Catálogo.`);
              if (callbacks.onChanged) callbacks.onChanged();
              openCatalogModal(nextDraft, callbacks);
            });
          });
        };

        bindRows();

        dialog.querySelector('#modalBtnSaveCurrent')?.addEventListener('click', async () => {
          if (!currentDraft) return;
          const saved = await global.store.saveSong(currentDraft);
          showToast(
            saved._isUpdate ? `"${saved.title}" atualizada no Catálogo!` : `"${saved.title}" salva no Catálogo!`,
            'success'
          );
          if (callbacks.onSavedCurrent) callbacks.onSavedCurrent(saved);
          if (callbacks.onChanged) callbacks.onChanged();
          const refreshed = await global.store.listSongs({ sort: 'recent' });
          const headerEl = dialog.querySelector('#modalSongsHeader');
          if (headerEl) headerEl.textContent = `Cifras Salvas (${refreshed.length})`;
          listEl.innerHTML = buildListHtml(refreshed);
          bindRows();
        });

        dialog.querySelector('#modalBtnSyncCatalogQr')?.addEventListener('click', async () => {
          const all = await global.store.listSongs({ sort: 'recent' });
          if (!all.length) {
            showToast('Nenhuma cifra no Catálogo para sincronizar.', 'error');
            return;
          }
          const compactSongs = all.map((s) => ({
            id: s.id,
            title: s.title,
            artist: s.artist,
            key: s.key,
            fontSize: s.fontSize,
            chordColor: s.chordColor,
            content: s.content,
            category: s.category,
            bpm: s.bpm,
            ...(Array.isArray(s.acordesRecorrentes) && s.acordesRecorrentes.length
              ? { acordesRecorrentes: [...s.acordesRecorrentes] }
              : {}),
          }));
          openShareQrModal({
            mode: 'catalog',
            payload: { v: 1, type: 'catalog', songs: compactSongs },
            title: 'Sincronizar Catálogo via QR Code',
            subtitle: `${all.length} ${all.length === 1 ? 'cifra empacotada' : 'cifras empacotadas'} • Mescla segura sem apagar cifras locais`,
          });
        });
      },
    });
  }

  /**
   * Modal: Criar ou Editar Setlist
   */
  async function openSetlistFormModal(existing = null, onSaved = null) {
    const allSongs = await global.store.listSongs({ sort: 'title' });
    const selectedIds = new Set(existing?.songIds || []);

    openModal({
      title: existing ? 'Editar Setlist' : 'Novo Setlist',
      subtitle: 'Organize a ordem das músicas para culto, ensaio ou show',
      iconName: 'listMusic',
      bodyHtml: `
        <div class="form-group">
          <label class="form-label" for="slName">Nome do Setlist</label>
          <input id="slName" class="form-control" type="text" placeholder="Ex: Culto de Domingo, Ensaio Acústico..." value="${escapeHtml(existing?.name || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="slDesc">Observações (opcional)</label>
          <input id="slDesc" class="form-control" type="text" placeholder="Ex: Abertura em G, encerramento calmo..." value="${escapeHtml(existing?.description || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">Selecionar músicas (${allSongs.length} disponíveis)</label>
          <div class="modal-list">
            ${allSongs
              .map(
                (s) => `
              <label class="modal-list-item" style="cursor:pointer">
                <span style="display:flex;align-items:center;gap:0.6rem;min-width:0">
                  <input type="checkbox" class="sl-song-check" value="${escapeHtml(s.id)}" ${selectedIds.has(s.id) ? 'checked' : ''} style="accent-color:var(--brand-600);width:16px;height:16px" />
                  <span style="min-width:0">
                    <span style="display:block;font-size:0.82rem;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(s.title)}</span>
                    <span style="display:block;font-size:0.72rem;color:var(--text-muted)">${escapeHtml(s.artist || 'Sem artista')} • Tom ${escapeHtml(s.preferredKey || s.key)}</span>
                  </span>
                </span>
              </label>`
              )
              .join('')}
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
        <button type="button" class="btn btn-primary" id="btnSaveSetlist">${icon('save', 14)} <span>Salvar Setlist</span></button>
      `,
      onMount(dialog, close) {
        const nameInput = dialog.querySelector('#slName');
        nameInput.focus();

        dialog.querySelector('#btnSaveSetlist').addEventListener('click', async () => {
          const name = nameInput.value.trim();
          if (!name) {
            showToast('Informe um nome para o setlist.', 'error');
            nameInput.focus();
            return;
          }
          const checked = Array.from(dialog.querySelectorAll('.sl-song-check:checked')).map((c) => c.value);
          const ordered = [
            ...(existing?.songIds || []).filter((id) => checked.includes(id)),
            ...checked.filter((id) => !(existing?.songIds || []).includes(id)),
          ];
          const saved = await global.store.saveSetlist({
            id: existing?.id,
            name,
            description: dialog.querySelector('#slDesc').value.trim(),
            songIds: ordered,
          });
          showToast(existing ? 'Setlist atualizado!' : 'Setlist criado com sucesso!', 'success');
          close();
          if (onSaved) onSaved(saved);
        });
      },
    });
  }

  /**
   * Modal: Adicionar uma música a um Setlist
   */
  async function openAddToSetlistModal(song, onChanged = null) {
    const setlists = await global.store.listSetlists();

    openModal({
      title: 'Adicionar a Setlist',
      subtitle: `${song.title} — ${song.artist || 'Sem artista'}`,
      iconName: 'listMusic',
      bodyHtml: `
        <div class="modal-list">
          ${
            setlists.length
              ? setlists
                  .map((sl) => {
                    const has = (sl.songIds || []).includes(song.id);
                    return `
                  <div class="modal-list-item">
                    <div>
                      <div style="font-size:0.84rem;font-weight:700;color:var(--text-primary)">${escapeHtml(sl.name)}</div>
                      <div style="font-size:0.72rem;color:var(--text-muted)">${(sl.songIds || []).length} músicas</div>
                    </div>
                    <button type="button" class="btn ${has ? 'btn-soft' : 'btn-primary'} btn-sm" data-toggle-sl="${escapeHtml(sl.id)}">
                      ${has ? 'Remover' : 'Adicionar'}
                    </button>
                  </div>`;
                  })
                  .join('')
              : `<p style="font-size:0.82rem;color:var(--text-muted);text-align:center;padding:1rem 0">Nenhum setlist criado ainda.</p>`
          }
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-soft" id="btnQuickNewSetlist">${icon('plus', 14)} <span>Criar novo setlist</span></button>
        <button type="button" class="btn btn-secondary" data-modal-close>Fechar</button>
      `,
      onMount(dialog) {
        dialog.querySelectorAll('[data-toggle-sl]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const slId = btn.dataset.toggleSl;
            const sl = await global.store.getSetlist(slId);
            if (!sl) return;
            if (sl.songIds.includes(song.id)) {
              const ok = await confirmDialog({
                title: 'Remover cifra do setlist',
                message: `Tem certeza que deseja excluir '${song.title}' do setlist '${sl.name}'? Essa ação não pode ser desfeita.`,
                cancelLabel: 'Cancelar',
                confirmLabel: 'Sim, excluir',
                danger: true,
              });
              if (!ok) {
                openAddToSetlistModal(song, onChanged);
                return;
              }
              await global.store.removeSongFromSetlist(slId, song.id);
              showToast(`Removida de "${sl.name}".`);
            } else {
              await global.store.addSongToSetlist(slId, song.id);
              showToast(`Adicionada a "${sl.name}"!`, 'success');
            }
            if (onChanged) onChanged();
            openAddToSetlistModal(song, onChanged);
          });
        });

        dialog.querySelector('#btnQuickNewSetlist').addEventListener('click', () => {
          openSetlistFormModal({ name: '', description: '', songIds: [song.id] }, () => {
            if (onChanged) onChanged();
          });
        });
      },
    });
  }

  /**
   * Modal: Dicionário de Acordes para Teclado / Piano (2 oitavas em SVG)
   */
  function openChordDictionaryModal(chordsInSong = [], focusedChord = null) {
    const uniqueChords = Array.from(new Set(chordsInSong.filter(Boolean)));
    const fallbackChords = DEFAULT_PIANO_CHORDS;
    const listToShow = uniqueChords.length ? uniqueChords : fallbackChords;

    const renderGrid = (items) => {
      if (!items.length) {
        return `<p style="font-size:0.82rem;color:var(--text-muted);text-align:center;padding:1.5rem 0">Nenhum acorde encontrado para esse filtro.</p>`;
      }
      return `
        <div class="chord-dict-grid">
          ${items
            .map(
              (c) => `
            <div class="chord-diagram-card" style="${focusedChord === c ? 'border-color:var(--brand-500);box-shadow:0 0 0 2px var(--brand-100)' : ''}">
              <div class="chord-diagram-name">${escapeHtml(c)}</div>
              ${renderPianoChordCardInner(c)}
            </div>`
            )
            .join('')}
        </div>`;
    };

    openModal({
      title: focusedChord ? `Acorde no Teclado: ${focusedChord}` : 'Dicionário de Acordes — Teclado / Piano',
      subtitle: uniqueChords.length
        ? `${uniqueChords.length} acordes identificados na cifra atual (2 oitavas)`
        : 'Mini-teclados de 2 oitavas (C a B) com indicação de baixo invertido',
      iconName: 'bookOpen',
      large: true,
      bodyHtml: `
        <div style="display:flex;gap:0.5rem;align-items:center">
          <input type="text" id="chordDictSearch" class="form-control" placeholder="Filtrar ou digitar qualquer acorde (ex: C/G, Fm6/Ab, Dm7(9), Eb9)..." value="${escapeHtml(focusedChord || '')}" />
          ${
            uniqueChords.length
              ? `<button type="button" class="btn btn-secondary btn-sm" id="btnToggleAllChords">Ver todos</button>`
              : ''
          }
        </div>
        <div class="chord-dict-legend">
          <span class="chord-legend-item"><span class="chord-legend-swatch" style="background:#0284c7"></span>Notas do acorde</span>
          <span class="chord-legend-item"><span class="chord-legend-swatch" style="background:#0f172a;border:1px solid #38bdf8"></span>Baixo invertido (mão esquerda)</span>
        </div>
        <div id="chordDictContainer">${renderGrid(focusedChord ? [focusedChord, ...listToShow.filter((x) => x !== focusedChord)] : listToShow)}</div>
      `,
      footerHtml: `<button type="button" class="btn btn-secondary" data-modal-close>Fechar</button>`,
      onMount(dialog) {
        let showingAll = !uniqueChords.length;
        const input = dialog.querySelector('#chordDictSearch');
        const container = dialog.querySelector('#chordDictContainer');
        const toggleBtn = dialog.querySelector('#btnToggleAllChords');

        const update = () => {
          const rawQ = input.value.trim();
          const q = rawQ.toLowerCase();
          const pool = showingAll ? Array.from(new Set([...uniqueChords, ...fallbackChords])) : listToShow;
          let filtered = q ? pool.filter((c) => c.toLowerCase().includes(q)) : pool;

          // Se o usuário digitou um acorde válido que não está na lista, gera o teclado dinamicamente na hora
          if (rawQ && !filtered.some((c) => c.toLowerCase() === q) && resolvePianoChord(rawQ)) {
            filtered = [rawQ, ...filtered];
          }
          container.innerHTML = renderGrid(filtered);
        };

        input.addEventListener('input', update);
        toggleBtn?.addEventListener('click', () => {
          showingAll = !showingAll;
          toggleBtn.textContent = showingAll ? 'Só da música' : 'Ver todos';
          update();
        });
      },
    });
  }

  /**
   * Modal: Opções da Cifra (Categoria, BPM, Cor, Fonte)
   */
  function openSongOptionsModal(song, onApply) {
    openModal({
      title: 'Opções da Cifra',
      subtitle: song.title || 'Configurações da música',
      iconName: 'sliders',
      bodyHtml: `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem">
          <div class="form-group">
            <label class="form-label" for="optCategory">Categoria / Estilo</label>
            <input id="optCategory" class="form-control" type="text" value="${escapeHtml(song.category || 'Adoração')}" placeholder="Ex: Adoração, Louvor, MPB" />
          </div>
          <div class="form-group">
            <label class="form-label" for="optBpm">Andamento (BPM)</label>
            <input id="optBpm" class="form-control" type="number" min="30" max="240" value="${escapeHtml(song.bpm || '')}" placeholder="Ex: 72" />
          </div>
          <div class="form-group">
            <label class="form-label" for="optFontSize">Fonte da Cifra (pt)</label>
            <input id="optFontSize" class="form-control" type="number" step="0.5" min="7" max="24" value="${escapeHtml(song.fontSize || 10.5)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="optColor">Cor dos Acordes</label>
            <input id="optColor" class="form-control" type="color" value="${escapeHtml(song.chordColor || DEFAULT_COLOR)}" style="height:38px;padding:3px" />
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
        <button type="button" class="btn btn-primary" id="btnApplySongOpts">Aplicar</button>
      `,
      onMount(dialog, close) {
        dialog.querySelector('#btnApplySongOpts').addEventListener('click', () => {
          const updated = {
            category: dialog.querySelector('#optCategory').value.trim() || 'Geral',
            bpm: Number(dialog.querySelector('#optBpm').value) || null,
            fontSize: parseFloat(dialog.querySelector('#optFontSize').value) || 10.5,
            chordColor: dialog.querySelector('#optColor').value || DEFAULT_COLOR,
          };
          close();
          if (onApply) onApply(updated);
        });
      },
    });
  }

  const SYNC_BASE_URL = 'https://gabrielsoaresevt.github.io/Cifra-JAM/';

  /**
   * Renderiza o QR Code em alta resolução com nível de correção L (módulos maiores e leitura mais rápida)
   * e recorta exatamente a área útil da matriz para eliminar sobras assimétricas do QRious.
   */
  function renderCrispQrCanvas(canvas, value) {
    const tempCanvas = document.createElement('canvas');
    new global.QRious({
      element: tempCanvas,
      value,
      size: 600,
      level: 'L',
      background: '#ffffff',
      foreground: '#0f172a',
      padding: 0,
    });

    const tCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
    const w = tempCanvas.width;
    const h = tempCanvas.height;
    const imgData = tCtx.getImageData(0, 0, w, h).data;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (imgData[idx] < 200 || imgData[idx + 1] < 200 || imgData[idx + 2] < 200) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX >= minX && maxY >= minY) {
      const qrW = maxX - minX + 1;
      const qrH = maxY - minY + 1;
      const qrSide = Math.max(qrW, qrH);
      canvas.width = qrSide;
      canvas.height = qrSide;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, qrSide, qrSide);
      const offsetX = Math.floor((qrSide - qrW) / 2);
      const offsetY = Math.floor((qrSide - qrH) / 2);
      ctx.drawImage(tempCanvas, minX, minY, qrW, qrH, offsetX, offsetY, qrW, qrH);
      return;
    }

    new global.QRious({
      element: canvas,
      value,
      size: 300,
      level: 'L',
      background: '#ffffff',
      foreground: '#0f172a',
      padding: null,
    });
  }

  /**
   * Modal: Compartilhamento / Transferência via QR Code e Link Comprimido (lz-string + QRious)
   */
  function openShareQrModal({ mode = 'song', payload, title, subtitle }) {
    if (typeof global.LZString === 'undefined' || typeof global.LZString.compressToEncodedURIComponent !== 'function') {
      showToast('Biblioteca de compressão indisponível offline. Conecte-se à internet para gerar o link.', 'error');
      return;
    }

    const compressed = global.LZString.compressToEncodedURIComponent(JSON.stringify(payload));
    const syncUrl = `${SYNC_BASE_URL}#sync=${compressed}`;

    const urlLen = syncUrl.length;
    const tooLargeForQr = urlLen > 2900;
    const denseQr = urlLen > 1600 && !tooLargeForQr;
    const hasQrLib = typeof global.QRious === 'function';

    let warningHtml = '';
    if (tooLargeForQr) {
      warningHtml = `
        <div class="qr-warning-banner is-warn">
          <strong>Catálogo muito grande para um único QR Code (${urlLen} caracteres).</strong><br/>
          Use o botão <strong>Copiar link</strong> abaixo para enviar por WhatsApp/Telegram, ou envie cifras individuais pelo botão <em>Enviar para celular</em> no editor.
        </div>`;
    } else if (denseQr) {
      warningHtml = `
        <div class="qr-warning-banner is-warn">
          <strong>Atenção:</strong> o catálogo possui muitos dados (${urlLen} caracteres) e o QR Code ficou denso. Se a câmera demorar para ler, copie o link abaixo ou envie cifras individuais.
        </div>`;
    }

    openModal({
      title: title || (mode === 'catalog' ? 'Sincronizar Catálogo via QR Code' : 'Enviar Cifra para Celular'),
      subtitle: subtitle || 'Escaneie com a câmera do celular ou copie o link comprimido',
      iconName: 'qrCode',
      bodyHtml: `
        <div class="qr-modal-box">
          ${
            !tooLargeForQr && hasQrLib
              ? `<div class="qr-canvas-frame">
                  <canvas id="qrShareCanvas" aria-label="QR Code de sincronização"></canvas>
                </div>`
              : !tooLargeForQr
                ? `<div class="qr-warning-banner is-warn">Biblioteca de QR Code indisponível offline. Você ainda pode copiar o link comprimido abaixo.</div>`
                : ''
          }

          ${warningHtml}

          <div class="form-group" style="width:100%;text-align:left">
            <label class="form-label" for="qrShareUrlInput">Link comprimido (${urlLen} caracteres)</label>
            <div class="qr-link-row">
              <input id="qrShareUrlInput" class="qr-link-input" type="text" readonly value="${escapeHtml(syncUrl)}" />
              <button type="button" class="btn btn-primary btn-sm" id="btnCopyShareUrl" style="min-height:38px">
                ${icon('copy', 14)}
                <span>Copiar link</span>
              </button>
            </div>
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn btn-secondary" data-modal-close>Fechar</button>`,
      onMount(dialog) {
        const canvas = dialog.querySelector('#qrShareCanvas');
        if (canvas && hasQrLib && !tooLargeForQr) {
          try {
            renderCrispQrCanvas(canvas, syncUrl);
          } catch {
            canvas.parentElement.innerHTML =
              '<p style="font-size:0.78rem;color:var(--text-muted);margin:0.5rem">Dados extensos demais para QR Code. Utilize o botão <strong>Copiar link</strong> abaixo.</p>';
          }
        }

        const inputEl = dialog.querySelector('#qrShareUrlInput');
        const copyBtn = dialog.querySelector('#btnCopyShareUrl');

        inputEl?.addEventListener('click', () => inputEl.select());

        copyBtn?.addEventListener('click', async () => {
          let copied = false;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
              await navigator.clipboard.writeText(syncUrl);
              copied = true;
            } catch {
              copied = false;
            }
          }
          if (!copied && inputEl) {
            inputEl.select();
            inputEl.setSelectionRange(0, syncUrl.length);
            try {
              copied = document.execCommand('copy');
            } catch {
              copied = false;
            }
          }

          if (copied) {
            copyBtn.innerHTML = `${icon('check', 14)} <span>Copiado!</span>`;
            showToast('Link de sincronização copiado!', 'success');
            setTimeout(() => {
              if (copyBtn) copyBtn.innerHTML = `${icon('copy', 14)} <span>Copiar link</span>`;
            }, 2200);
          } else {
            showToast('Selecione e copie o link manualmente.', 'error');
          }
        });
      },
    });
  }

  global.AppModals = {
    openCatalogModal,
    openSetlistFormModal,
    openAddToSetlistModal,
    openChordDictionaryModal,
    openSongOptionsModal,
    openShareQrModal,
  };
})(window);
