/**
 * app.js — Controlador SPA do Cifra JAM (padrão loadPage / renderPage do GranaSync)
 *
 * Telas disponíveis:
 * - editor    : Estúdio Cifra JAM (split-screen Editor + Pré-visualização Folha A4)
 * - home      : Catálogo pesquisável com filtros por artista, tom e ordenação
 * - song      : Visualizador / Modo Palco com transposição, tom preferido, auto-scroll e acordes clicáveis
 * - artists   : Agrupamento por artistas
 * - favorites : Cifras favoritadas
 * - setlists  : Organização de repertórios com ordem e reprodução sequencial no Palco
 */

(function (global) {
  'use strict';

  const { icon, escapeHtml, showToast, confirmDialog } = global.ModalUtils;
  const DEFAULT_COLOR = global.DEFAULT_CHORD_COLOR || '#0284C7';

  // =========================================================================
  // PARSER & TRANSPOSITOR MUSICAL
  // =========================================================================
  // Reconhece acordes completos (ex: Dm, Am, Bb, F7M, Eb9, Ab/C, Dm7(9), Dm(add9), Gm11, Cm6, C#m7(b5), G7+, F#°, Asus4, Cadd9)
  const CHORD_TOKEN_REGEX =
    /^[A-G](?:#|b)?(?:maj|min|dim|aug|sus|add|m|M|°|º)?(?:[0-9]{1,2})?(?:M|\+|°|º)?(?:sus[24]?|add[0-9]{1,2}|dim|aug)?(?:\((?:add|sus|maj|min|dim|aug|#|b|\+|-)?[0-9]{1,2}(?:[,\/](?:add|sus|#|b|\+|-)?[0-9]{1,2})*\)|(?:#|b)[0-9]{1,2}|\/[0-9]{1,2})*(?:\/[A-G](?:#|b)?)?$/;

  const INVISIBLE_CHARS_REGEX = /[\uFEFF\u200B\u200C\u200D\u2060\r]/g;
  const TOKEN_SPLIT_REGEX = /(\s+|[|\[\],;:—–•·]+)/;
  const SEPARATOR_ONLY_REGEX = /^(?:\s+|[|\(\)\[\],;:—–•·\/\\\-]+)$/;
  const MUSICAL_ANNOTATION_REGEX = /^(?:[xX]\d+|\d+[xX]|bis)$/i;

  const NOTES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const NOTES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

  function cleanInvisible(str) {
    return String(str ?? '').replace(INVISIBLE_CHARS_REGEX, '');
  }

  function isValidChordToken(rawToken) {
    const cleaned = cleanInvisible(rawToken);
    return Boolean(cleaned) && CHORD_TOKEN_REGEX.test(cleaned);
  }

  function noteIndex(note) {
    let idx = NOTES_SHARP.indexOf(note);
    if (idx === -1) idx = NOTES_FLAT.indexOf(note);
    return idx;
  }

  function transposeNote(note, semitones, preferFlat = false) {
    const idx = noteIndex(note);
    if (idx === -1) return note;
    const newIdx = ((idx + semitones) % 12 + 12) % 12;
    return preferFlat ? NOTES_FLAT[newIdx] : NOTES_SHARP[newIdx];
  }

  function transposeChordToken(chord, semitones, preferFlat) {
    return chord.replace(/([A-G](#|b)?)/g, (match) => transposeNote(match, semitones, preferFlat));
  }

  function semitonesBetween(fromKey, toKey) {
    const fromRoot = (String(fromKey || '').match(/^[A-G](#|b)?/) || [])[0];
    const toRoot = (String(toKey || '').match(/^[A-G](#|b)?/) || [])[0];
    const a = noteIndex(fromRoot);
    const b = noteIndex(toRoot);
    if (a === -1 || b === -1) return 0;
    return ((b - a) % 12 + 12) % 12;
  }

  /**
   * Tokeniza uma linha preservando 100% dos espaços, tabulações e separadores.
   * Reconhece acordes na coluna 0 (^), após espaços ou colados a |, (, [, /, etc.
   */
  function analyzeChordLine(rawLine) {
    const line = cleanInvisible(rawLine);
    if (!line.trim()) {
      return { isEmpty: true, isChordLine: false, sectionPrefix: '', tokens: [] };
    }

    // Detecta marcação de seção no início (ex: [Intro], [Verso 1], [Refrão]:), exceto quando o conteúdo entre [] for um acorde (ex: [Dm])
    let sectionPrefix = '';
    let rest = line;
    const secMatch = line.match(/^(\s*\[([^\]]+)\]\s*:?)(.*)$/);
    if (secMatch && !isValidChordToken(secMatch[2].trim())) {
      sectionPrefix = secMatch[1];
      rest = secMatch[3];
    }

    const rawParts = rest.split(TOKEN_SPLIT_REGEX).filter((p) => p !== '');
    const tokens = [];

    const pushAtomic = (chunk) => {
      if (!chunk) return;
      if (SEPARATOR_ONLY_REGEX.test(chunk)) {
        tokens.push({ text: chunk, isChord: false, isSeparator: true });
        return;
      }
      if (isValidChordToken(chunk)) {
        tokens.push({ text: chunk, isChord: true, isSeparator: false });
        return;
      }

      // Descasca parênteses externos de agrupamento ex: "(Dm)", "(Dm7(9))", "(Dm", "Bb)" sem quebrar "Dm7(9)"
      const leadParens = chunk.match(/^(\(+)(.+)$/);
      if (leadParens) {
        tokens.push({ text: leadParens[1], isChord: false, isSeparator: true });
        pushAtomic(leadParens[2]);
        return;
      }
      const trailParens = chunk.match(/^(.+?)(\)+)$/);
      if (trailParens && !isValidChordToken(chunk)) {
        // Só descasca ")" externo se houver mais ")" que "(" no trecho
        const opens = (chunk.match(/\(/g) || []).length;
        const closes = (chunk.match(/\)/g) || []).length;
        if (closes > opens) {
          const extra = closes - opens;
          pushAtomic(chunk.slice(0, chunk.length - extra));
          tokens.push({ text: chunk.slice(chunk.length - extra), isChord: false, isSeparator: true });
          return;
        }
      }

      // Caso contenha "/" mas não seja um único acorde com baixo (ex: "/Dm" ou "Dm/Am"), separa na barra preservando posições
      if (chunk.includes('/')) {
        const subParts = chunk.split(/(\/)/).filter((p) => p !== '');
        if (subParts.length > 1) {
          for (const sub of subParts) {
            if (sub === '/') {
              tokens.push({ text: sub, isChord: false, isSeparator: true });
            } else {
              pushAtomic(sub);
            }
          }
          return;
        }
      }

      tokens.push({ text: chunk, isChord: false, isSeparator: false });
    };

    for (const part of rawParts) {
      pushAtomic(part);
    }

    let chordCount = 0;
    let wordCount = 0;
    for (const t of tokens) {
      if (t.isSeparator || MUSICAL_ANNOTATION_REGEX.test(t.text)) continue;
      wordCount++;
      if (t.isChord) chordCount++;
    }

    const nonChordWords = wordCount - chordCount;
    // Linha de acordes: todos os tokens válidos são acordes OU >=2 acordes compondo >=65% das palavras.
    // Evita falsos positivos em versos iniciados com "A" ou "E" (ex: "A luz...", "E quando...").
    const chordLine =
      chordCount > 0 &&
      (nonChordWords === 0 || (chordCount >= 2 && chordCount / Math.max(1, wordCount) >= 0.65));

    return {
      isEmpty: false,
      isChordLine: chordLine,
      sectionPrefix,
      tokens,
      cleanLine: line,
    };
  }

  function isChordLine(line) {
    return analyzeChordLine(line).isChordLine;
  }

  const TONE_OPTIONS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  function transposeContent(content, currentKey, semitones, preferFlatOverride = null) {
    if (!semitones && preferFlatOverride === null) return { key: currentKey, content };
    const currentRoot = (String(currentKey || '').match(/^[A-G](#|b)?/) || ['C'])[0];
    const useFlatsInit =
      preferFlatOverride !== null
        ? preferFlatOverride
        : currentRoot.includes('b') || ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb'].includes(currentRoot);
    const newRoot = transposeNote(currentRoot, semitones, useFlatsInit);
    const preferFlat =
      preferFlatOverride !== null
        ? preferFlatOverride
        : newRoot.includes('b') || ['F', 'Bb', 'Eb', 'Ab', 'Db'].includes(newRoot);

    const newKey = String(currentKey || '').trim()
      ? String(currentKey).replace(/^[A-G](#|b)?/, newRoot)
      : newRoot;

    const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
    const transposedLines = lines.map((line) => {
      const info = analyzeChordLine(line);
      if (!info.isChordLine) return line;
      const body = info.tokens
        .map((t) => (t.isChord ? transposeChordToken(t.text, semitones, preferFlat) : t.text))
        .join('');
      return info.sectionPrefix + body;
    });

    return { key: newKey, content: transposedLines.join('\n') };
  }

  function extractChords(content) {
    const found = [];
    const seen = new Set();
    String(content || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .forEach((line) => {
        const info = analyzeChordLine(line);
        if (!info.isChordLine) return;
        info.tokens.forEach((t) => {
          if (t.isChord && !seen.has(t.text)) {
            seen.add(t.text);
            found.push(t.text);
          }
        });
      });
    return found;
  }

  function formatChordLineHtml(line, chordColor, clickable = false) {
    const info = analyzeChordLine(line);
    if (info.isEmpty) return '&nbsp;';

    if (!info.isChordLine) {
      if (info.sectionPrefix && !info.tokens.some((t) => !t.isSeparator)) {
        return `<span class="section-tag">${escapeHtml(info.cleanLine)}</span>`;
      }
      return escapeHtml(info.cleanLine);
    }

    const prefixHtml = info.sectionPrefix
      ? `<span class="section-tag">${escapeHtml(info.sectionPrefix)}</span>`
      : '';

    const bodyHtml = info.tokens
      .map((item) => {
        if (item.isChord) {
          const cls = clickable ? 'chord-token chord-token-clickable' : 'chord-token';
          const attr = clickable
            ? ` data-chord-click="${escapeHtml(item.text)}" title="Ver diagrama de ${escapeHtml(item.text)}"`
            : '';
          return `<span class="${cls}" style="color:${escapeHtml(chordColor)}"${attr}>${escapeHtml(item.text)}</span>`;
        }
        return escapeHtml(item.text);
      })
      .join('');

    return prefixHtml + bodyHtml;
  }

  function renderChordSheetHtml(content, chordColor, clickable = false) {
    return String(content || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => `<div>${formatChordLineHtml(line, chordColor, clickable)}</div>`)
      .join('');
  }

  // =========================================================================
  // TÍTULO AUTOMÁTICO DE IMPRESSÃO / PDF & GERADOR DE PDF A4
  // =========================================================================
  const DEFAULT_DOCUMENT_TITLE = 'Cifra JAM';

  function formatPdfDocumentTitle(title, key) {
    const safeTitle = String(title || '').trim() || 'Sem Título';
    const safeKey = String(key || '').trim();
    return safeKey ? `Cifra JAM - ${safeTitle} - Tom ${safeKey}` : `Cifra JAM - ${safeTitle}`;
  }

  function printWithAutoTitle(title, key) {
    const restoreTitle = () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
      global.onafterprint = null;
      global.removeEventListener('afterprint', restoreTitle);
    };

    document.title = formatPdfDocumentTitle(title, key);
    global.onafterprint = restoreTitle;
    global.addEventListener('afterprint', restoreTitle, { once: true });
    global.print();
  }

  function formatShortDate(dateValue) {
    if (!dateValue) return '';
    const d = new Date(dateValue.length === 10 ? `${dateValue}T12:00:00` : dateValue);
    if (isNaN(d.getTime())) return String(dateValue);
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function hexToRgb(hex) {
    const clean = (hex || DEFAULT_COLOR).replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
    if (isNaN(n)) return [2, 132, 199];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  async function generateSongPdf(song) {
    if (!global.jspdf || !global.jspdf.jsPDF || !global.FONTS) {
      printWithAutoTitle(song.title, song.key);
      return;
    }

    try {
      const { jsPDF } = global.jspdf;
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      [
        ['cour', 'CourierNew', 'normal'],
        ['courbd', 'CourierNew', 'bold'],
        ['calibri', 'Calibri', 'normal'],
        ['calibrib', 'Calibri', 'bold'],
      ].forEach(([k, n, s]) => {
        if (global.FONTS[k]) {
          doc.addFileToVFS(k + '.ttf', global.FONTS[k]);
          doc.addFont(k + '.ttf', n, s, undefined, 'Identity-H');
        }
      });

      const W = doc.internal.pageSize.getWidth();
      const H = doc.internal.pageSize.getHeight();
      const M = 42;
      const size = parseFloat(song.fontSize) || 10.5;
      const lh = size * 1.44;
      const accentRgb = hexToRgb(song.chordColor || DEFAULT_COLOR);
      const black = [24, 24, 27];
      const muted = [100, 100, 108];
      let y = M + 12;

      const keyVal = (song.key || '—').trim();
      const keyLabel = 'Tom: ';
      doc.setFont('Calibri', 'bold').setFontSize(11);
      const keyW = doc.getTextWidth(keyLabel + keyVal);

      doc.setFont('Calibri', 'bold').setFontSize(15);
      const titleLines = doc.splitTextToSize(song.title || 'Sem Título', W - 2 * M - keyW - 18);
      doc.setTextColor(...black).text(titleLines, M, y);

      doc.setFont('Calibri', 'bold').setFontSize(11);
      const kx = W - M - keyW;
      doc.setTextColor(...black).text(keyLabel, kx, y);
      doc.setTextColor(...accentRgb).text(keyVal, kx + doc.getTextWidth(keyLabel), y);

      y += (titleLines.length - 1) * 18 + 16;
      if (song.artist && song.artist.trim()) {
        doc.setFont('Calibri', 'normal').setFontSize(12).setTextColor(...muted).text(song.artist.trim(), M, y);
        y += 14;
      }

      doc.setDrawColor(228, 228, 231).setLineWidth(0.7).line(M, y, W - M, y);
      y += 18;

      const limit = H - 50;
      String(song.content || '')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .forEach((rawLine) => {
          const info = analyzeChordLine(rawLine);
          if (info.isEmpty) {
            y += size * 0.65;
            return;
          }
          if (y > limit) {
            doc.addPage();
            y = M + 12;
          }
          doc.setFontSize(size);
          if (info.isChordLine) {
            let x = M;
            if (info.sectionPrefix) {
              doc.setFont('CourierNew', 'bold').setTextColor(...black).text(info.sectionPrefix, x, y);
              x += doc.getTextWidth(info.sectionPrefix);
            }
            info.tokens.forEach((t) => {
              if (t.isChord) {
                doc.setFont('CourierNew', 'bold').setTextColor(...accentRgb).text(t.text, x, y);
              } else {
                doc.setFont('CourierNew', 'normal').setTextColor(...black).text(t.text, x, y);
              }
              x += doc.getTextWidth(t.text);
            });
          } else if (info.sectionPrefix && !info.tokens.some((t) => !t.isSeparator)) {
            doc.setFont('CourierNew', 'bold').setTextColor(...black).text(info.cleanLine, M, y);
          } else {
            doc.setFont('CourierNew', 'normal').setTextColor(...black).text(info.cleanLine, M, y);
          }
          y += lh;
        });

      const total = doc.getNumberOfPages();
      for (let i = 1; i <= total; i++) {
        doc.setPage(i);
        doc.setFont('Calibri', 'normal').setFontSize(9.5).setTextColor(...muted);
        doc.text(`${i}/${total}`, W - M, H - 26, { align: 'right' });
      }

      const rawDocName = formatPdfDocumentTitle((song.title || '').split('/')[0].trim(), song.key);
      const safeName = rawDocName.replace(/[\\/:*?"<>|]/g, '').trim();
      const fileName = (safeName || 'Cifra JAM - Sem Título') + '.pdf';

      const dir = await global.store.getLocalDirectory(false, false);
      if (dir) {
        try {
          const sub = await dir.getDirectoryHandle('pdf', { create: true });
          const fh = await sub.getFileHandle(fileName, { create: true });
          const w = await fh.createWritable();
          await w.write(doc.output('blob'));
          await w.close();
          showToast(`PDF salvo em ${dir.name}\\pdf\\${fileName}`, 'success');
          return;
        } catch {
          // Cai para download normal
        }
      }

      doc.save(fileName);
      showToast(`PDF "${fileName}" gerado com sucesso!`, 'success');
    } catch (err) {
      showToast('Erro ao gerar PDF: ' + (err.message || err), 'error');
    }
  }

  // =========================================================================
  // MOTOR DE INSERÇÃO DE ACORDES POR CLIQUE (CLICK-TO-CHORD)
  // =========================================================================
  const CHORD_PALETTE = {
    major: ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
    minor: ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'Abm', 'Am', 'Bbm', 'Bm'],
    dim: [
      'Cdim', 'C°', 'C#°', 'Ddim', 'D°', 'D#°', 'Edim', 'Em7(b5)',
      'Fdim', 'F#°', 'F#m7(b5)', 'Gdim', 'G#°', 'Am7(b5)', 'Bm7(b5)', 'B°',
    ],
    extRoots: ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
    extMajorModifiers: ['7', '7M', '9', '4', 'sus4', 'add9', '6', '6/9', '7(9)', '7(b9)', '7+', 'dim'],
    extMinorModifiers: ['m7', 'm9', 'm6', 'm11', 'm7(9)', 'm7(b5)', 'm(add9)', 'm7M', 'm4', 'm(b5)'],
  };

  /**
   * Calcula dinamicamente os 7 graus do Campo Harmônico (tríades e tétrades) em ordem fixa (I -> VII)
   * para tons maiores ou menores naturais.
   */
  function getHarmonicField(keyStr) {
    const raw = String(keyStr || 'C').trim() || 'C';
    const rootMatch = raw.match(/^([A-G](#|b)?)/);
    const root = rootMatch ? rootMatch[1] : 'C';
    const isMinor = /^[A-G](#|b)?m(?!aj)/i.test(raw);
    const rootIdx = noteIndex(root);
    const safeIdx = rootIdx >= 0 ? rootIdx : 0;

    const flatMajors = ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb'];
    const flatMinors = ['D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab'];
    const preferFlat = root.includes('b') || (isMinor ? flatMinors.includes(root) : flatMajors.includes(root));
    const scaleNotes = preferFlat ? NOTES_FLAT : NOTES_SHARP;

    const intervals = isMinor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const degrees = isMinor
      ? ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII']
      : ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
    const triadSuffixes = isMinor
      ? ['m', 'm7(b5)', '', 'm', 'm', '', '']
      : ['', 'm', 'm', '', '', 'm', 'm7(b5)'];
    const tetradSuffixes = isMinor
      ? ['m7', 'm7(b5)', '7M', 'm7', 'm7', '7M', '7']
      : ['7M', 'm7', 'm7', '7M', '7', 'm7', 'm7(b5)'];

    const triads = intervals.map((semi, i) => ({
      degree: degrees[i],
      chord: scaleNotes[(safeIdx + semi) % 12] + triadSuffixes[i],
    }));

    const tetrads = intervals.map((semi, i) => ({
      degree: degrees[i],
      chord: scaleNotes[(safeIdx + semi) % 12] + tetradSuffixes[i],
    }));

    return {
      label: isMinor ? `${root}m (menor natural)` : `${root} (maior)`,
      isMinor,
      triads,
      tetrads,
    };
  }

  function getChordTokensWithSpans(line) {
    const info = analyzeChordLine(line);
    const spans = [];
    let pos = 0;
    if (info.sectionPrefix) {
      spans.push({
        text: info.sectionPrefix,
        start: 0,
        end: info.sectionPrefix.length,
        isChord: false,
        isSection: true,
        isSeparator: false,
      });
      pos = info.sectionPrefix.length;
    }
    for (const t of info.tokens) {
      spans.push({
        text: t.text,
        start: pos,
        end: pos + t.text.length,
        isChord: t.isChord,
        isSection: false,
        isSeparator: t.isSeparator,
      });
      pos += t.text.length;
    }
    return { info, spans };
  }

  function replaceChordInLine(chordLine, tokStart, tokEnd, newChord) {
    const before = chordLine.slice(0, tokStart);
    const after = chordLine.slice(tokEnd);
    const oldLen = tokEnd - tokStart;
    const diff = newChord.length - oldLen;

    if (!after.trim()) {
      return (before + newChord).replace(/[ \t]+$/, '');
    }

    if (diff === 0) {
      return before + newChord + after;
    }

    if (diff < 0) {
      // Novo acorde mais curto: compensa com espaços para manter os seguintes alinhados
      return before + newChord + ' '.repeat(Math.abs(diff)) + after;
    }

    // Novo acorde mais longo: consome espaços disponíveis após o acorde mantendo ao menos 1 espaço de separação
    const leadSpaceMatch = after.match(/^( +)/);
    if (leadSpaceMatch) {
      const avail = leadSpaceMatch[1].length;
      const keep = Math.max(1, avail - diff);
      return before + newChord + ' '.repeat(keep) + after.slice(avail);
    }

    return before + newChord + ' ' + after;
  }

  function insertChordInExistingLine(chordLine, col, newChord) {
    const safeCol = Math.max(0, col);
    const { spans } = getChordTokensWithSpans(chordLine);

    // Se clicar em cima de um acorde já existente na linha, substitui mantendo o alinhamento
    const hitChord = spans.find((s) => s.isChord && safeCol >= s.start && safeCol < s.end);
    if (hitChord) {
      return replaceChordInLine(chordLine, hitChord.start, hitChord.end, newChord);
    }

    // Garante separação mínima de 1 espaço caso clique encostado logo após o fim de um acorde anterior
    let insertCol = safeCol;
    if (insertCol > 0 && insertCol <= chordLine.length) {
      const prevChar = chordLine[insertCol - 1];
      if (prevChar && !/\s/.test(prevChar) && !['|', '(', '[', '/'].includes(prevChar)) {
        insertCol += 1;
      }
    }

    let padded = chordLine;
    if (padded.length < insertCol) {
      padded += ' '.repeat(insertCol - padded.length);
    }

    const before = padded.slice(0, insertCol);
    const rest = padded.slice(insertCol);

    if (!rest.trim()) {
      return (before + newChord).replace(/[ \t]+$/, '');
    }

    const leadSpaceMatch = rest.match(/^( +)/);
    const availSpaces = leadSpaceMatch ? leadSpaceMatch[1].length : 0;

    if (availSpaces > newChord.length) {
      // Cabe perfeitamente nos espaços existentes sem mover nenhum acorde à direita
      return (before + newChord + rest.slice(newChord.length)).replace(/[ \t]+$/, '');
    }

    // Espaço apertado: consome os espaços disponíveis e garante 1 espaço antes do próximo acorde
    return (before + newChord + ' ' + rest.slice(availSpaces)).replace(/[ \t]+$/, '');
  }

  function applyClickInsertChord(content, targetLineIdx, col, chord) {
    const cleanChord = String(chord || '').trim();
    if (!cleanChord) return content;

    const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
    if (targetLineIdx < 0 || targetLineIdx >= lines.length) return content;

    const safeCol = Math.max(0, col);
    const targetInfo = analyzeChordLine(lines[targetLineIdx]);

    if (targetInfo.isChordLine) {
      lines[targetLineIdx] = insertChordInExistingLine(lines[targetLineIdx], safeCol, cleanChord);
      return lines.join('\n');
    }

    const prevIdx = targetLineIdx - 1;
    if (prevIdx >= 0 && analyzeChordLine(lines[prevIdx]).isChordLine) {
      lines[prevIdx] = insertChordInExistingLine(lines[prevIdx], safeCol, cleanChord);
    } else {
      lines.splice(targetLineIdx, 0, ' '.repeat(safeCol) + cleanChord);
    }

    return lines.join('\n');
  }

  function applyClickReplaceChord(content, chordLineIdx, tokStart, tokEnd, newChord) {
    const cleanChord = String(newChord || '').trim();
    if (!cleanChord) {
      return applyClickEraseChord(content, chordLineIdx, tokStart, tokEnd);
    }
    const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
    if (chordLineIdx < 0 || chordLineIdx >= lines.length) return content;
    lines[chordLineIdx] = replaceChordInLine(lines[chordLineIdx], tokStart, tokEnd, cleanChord);
    return lines.join('\n');
  }

  function applyClickEraseChord(content, chordLineIdx, tokStart, tokEnd) {
    const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
    if (chordLineIdx < 0 || chordLineIdx >= lines.length) return content;

    const line = lines[chordLineIdx];
    const erased = (
      line.slice(0, tokStart) +
      ' '.repeat(Math.max(1, tokEnd - tokStart)) +
      line.slice(tokEnd)
    ).replace(/[ \t]+$/, '');

    if (!erased.trim()) {
      lines.splice(chordLineIdx, 1);
    } else {
      lines[chordLineIdx] = erased;
    }

    return lines.join('\n');
  }

  // =========================================================================
  // ESTADO GLOBAL DA SPA
  // =========================================================================
  const appState = {
    page: 'home',
    songId: null,
    setlistContext: null,
    catalogFilters: {
      query: '',
      artist: 'all',
      key: 'all',
      sort: 'recent',
    },
    settings: {
      theme: 'light',
      fontScale: 1,
      chordColor: DEFAULT_COLOR,
      fontSize: 10.5,
      editorViewMode: 'split',
      sidebarCollapsed: false,
      editorSideCollapsed: false,
    },
    editorDraft: null,
    editorMobileTab: 'editor',
    mobileMetaCollapsed: false,
    c2c: {
      mode: 'text', // 'text' | 'click'
      activeTab: 'major', // 'major' | 'minor' | 'dim' | 'ext' | 'harmonic'
      activeTool: 'stamp', // 'stamp' | 'eraser' | 'idle'
      activeChord: 'C',
      builderRoot: 'C',
      builderQuality: 'major', // 'major' | 'minor'
      paletteCollapsed: false,
      lastLoadedSongKey: null,
      undoStack: [],
    },
    stage: {
      song: null,
      displayKey: '',
      displayContent: '',
      fontSize: 11,
      chordColor: DEFAULT_COLOR,
      autoScroll: false,
      scrollSpeed: 1.2,
      rafId: null,
      lastTs: 0,
      scrollAcc: 0,
    },
  };

  // =========================================================================
  // TEMA, ESCALA DE FONTE, SIDEBAR & BUSCA GLOBAL
  // =========================================================================
  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    appState.settings.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    const slot = document.getElementById('themeIconSlot');
    if (slot) slot.innerHTML = icon(t === 'dark' ? 'sun' : 'moon', 16);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', t === 'dark' ? '#111114' : '#0284c7');
  }

  function applyFontScale(scale) {
    const clamped = Math.max(0.85, Math.min(1.25, Math.round(scale * 20) / 20));
    appState.settings.fontScale = clamped;
    document.documentElement.style.setProperty('--font-scale', String(clamped));
    const label = document.getElementById('fontScaleLabel');
    if (label) label.textContent = `${Math.round(clamped * 100)}%`;
  }

  function applySidebarCollapsed(collapsed) {
    const isCollapsed = Boolean(collapsed);
    appState.settings.sidebarCollapsed = isCollapsed;
    const sidebar = document.getElementById('appSidebar');
    if (sidebar) sidebar.classList.toggle('is-collapsed', isCollapsed);
    const btn = document.getElementById('btnToggleSidebar');
    if (btn) {
      btn.innerHTML = icon(isCollapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
      btn.title = isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-expanded', String(!isCollapsed));
    }
  }

  function openMobileDrawer() {
    document.getElementById('appSidebar')?.classList.add('open');
    document.getElementById('drawerBackdrop')?.classList.add('open');
  }

  function closeMobileDrawer() {
    document.getElementById('appSidebar')?.classList.remove('open');
    document.getElementById('drawerBackdrop')?.classList.remove('open');
  }

  async function refreshSidebarBadges() {
    const [songs, artists, favs, setlists] = await Promise.all([
      global.store.listSongs(),
      global.store.listArtists(),
      global.store.listFavorites(),
      global.store.listSetlists(),
    ]);
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    set('navCountSongs', songs.length);
    set('navCountArtists', artists.length);
    set('navCountFavorites', favs.length);
    set('navCountSetlists', setlists.length);
    const catalogBadge = document.getElementById('savedCountBadge');
    if (catalogBadge) catalogBadge.textContent = String(songs.length);
  }

  function setActiveNav(page) {
    document.querySelectorAll('.sidebar-nav .nav-item[data-nav]').forEach((el) => {
      el.classList.toggle('active', el.dataset.nav === page);
    });
  }

  function stopAutoScroll() {
    appState.stage.autoScroll = false;
    if (appState.stage.rafId) {
      cancelAnimationFrame(appState.stage.rafId);
      appState.stage.rafId = null;
    }
    appState.stage.lastTs = 0;
    const btn = document.getElementById('btnStageAutoScroll');
    if (btn) {
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-secondary');
      btn.innerHTML = `${icon('play', 14)} <span>Rolar</span>`;
    }
    const topBtn = document.getElementById('topbarBtnAutoScroll');
    if (topBtn) topBtn.classList.remove('active');
  }

  function startAutoScroll() {
    const main = document.getElementById('mainContent');
    if (!main) return;
    appState.stage.autoScroll = true;
    appState.stage.lastTs = performance.now();
    appState.stage.scrollAcc = 0;

    const btn = document.getElementById('btnStageAutoScroll');
    if (btn) {
      btn.classList.remove('btn-secondary');
      btn.classList.add('btn-primary');
      btn.innerHTML = `${icon('pause', 14)} <span>Pausar</span>`;
    }
    const topBtn = document.getElementById('topbarBtnAutoScroll');
    if (topBtn) topBtn.classList.add('active');

    const step = (ts) => {
      if (!appState.stage.autoScroll) return;
      const dt = Math.min(100, ts - appState.stage.lastTs);
      appState.stage.lastTs = ts;
      const pxPerSec = 14 + appState.stage.scrollSpeed * 22;
      appState.stage.scrollAcc += (pxPerSec * dt) / 1000;
      if (appState.stage.scrollAcc >= 1) {
        const delta = Math.floor(appState.stage.scrollAcc);
        appState.stage.scrollAcc -= delta;
        main.scrollTop += delta;
        if (main.scrollTop + main.clientHeight >= main.scrollHeight - 2) {
          stopAutoScroll();
          showToast('Fim da cifra alcançado.');
          return;
        }
      }
      appState.stage.rafId = requestAnimationFrame(step);
    };
    appState.stage.rafId = requestAnimationFrame(step);
  }

  function toggleAutoScroll() {
    if (appState.stage.autoScroll) stopAutoScroll();
    else startAutoScroll();
  }

  let activeEditorKeyHandler = null;

  function detachEditorKeyHandler() {
    if (activeEditorKeyHandler) {
      document.removeEventListener('keydown', activeEditorKeyHandler);
      activeEditorKeyHandler = null;
    }
  }

  // =========================================================================
  // ROTEAMENTO SPA: loadPage(page, params) & renderPage()
  // =========================================================================
  async function loadPage(page, params = {}) {
    stopAutoScroll();
    detachEditorKeyHandler();
    closeMobileDrawer();

    appState.page = page || 'editor';
    if (params.songId !== undefined) appState.songId = params.songId;
    if (params.setlistContext !== undefined) appState.setlistContext = params.setlistContext;
    else if (page !== 'song') appState.setlistContext = null;

    if (params.artistFilter !== undefined) {
      appState.catalogFilters.artist = params.artistFilter;
    }

    setActiveNav(appState.page);
    await renderPage();
    await refreshSidebarBadges();
  }

  async function renderPage() {
    const main = document.getElementById('mainContent');
    const topbarCtx = document.getElementById('topbarContextControls');
    if (!main) return;

    main.classList.toggle('is-editor-mode', appState.page === 'editor');
    main.scrollTop = 0;
    if (topbarCtx) topbarCtx.innerHTML = '';

    switch (appState.page) {
      case 'editor':
        await renderEditor(main);
        break;
      case 'home':
        await renderHome(main);
        break;
      case 'song':
        await renderSong(main, appState.songId);
        break;
      case 'artists':
        await renderArtists(main);
        break;
      case 'favorites':
        await renderFavorites(main);
        break;
      case 'setlists':
        await renderSetlists(main);
        break;
      default:
        await renderEditor(main);
    }
  }

  const SIDE_PANEL_WIDTH_KEY = 'cifraJamSidePanelWidth';
  const SIDE_PANEL_DEFAULT_WIDTH = 320;
  const SIDE_PANEL_MIN_WIDTH = 260;
  const SIDE_PANEL_MAX_WIDTH = 520;

  function clampSidePanelWidth(width) {
    const vwMax = Math.max(SIDE_PANEL_MIN_WIDTH, Math.floor((global.innerWidth || 1280) * 0.45));
    const maxW = Math.min(SIDE_PANEL_MAX_WIDTH, vwMax);
    const num = Number(width);
    if (!Number.isFinite(num)) return SIDE_PANEL_DEFAULT_WIDTH;
    return Math.round(Math.max(SIDE_PANEL_MIN_WIDTH, Math.min(maxW, num)));
  }

  function loadSavedSidePanelWidth() {
    try {
      const raw = global.localStorage?.getItem(SIDE_PANEL_WIDTH_KEY);
      if (raw !== null && raw !== '') {
        return clampSidePanelWidth(parseInt(raw, 10));
      }
    } catch (_) {
      // ignora erro de acesso ao localStorage
    }
    return SIDE_PANEL_DEFAULT_WIDTH;
  }

  function saveSidePanelWidth(width) {
    try {
      global.localStorage?.setItem(SIDE_PANEL_WIDTH_KEY, String(Math.round(width)));
    } catch (_) {
      // ignora erro de acesso ao localStorage
    }
  }

  // =========================================================================
  // TELA 1: ESTÚDIO / EDITOR CIFRA JAM
  // =========================================================================
  async function renderEditor(main) {
    if (!appState.editorDraft) {
      appState.editorDraft = await global.store.getEditorDraft();
    }
    const d = appState.editorDraft;
    const loadedKey = `${d.id || 'blank'}::${d.title || ''}`;
    if (appState.c2c.lastLoadedSongKey !== loadedKey) {
      appState.c2c.lastLoadedSongKey = loadedKey;
      appState.c2c.undoStack = [];
      appState.c2c.activeChord = String(d.key || 'C').trim() || 'C';
      appState.c2c.activeTool = 'stamp';
    }
    const allSongs = await global.store.listSongs();
    const isSavedInCatalog = Boolean(d.id && allSongs.some((s) => s.id === d.id));

    const isSideCollapsed = Boolean(appState.settings.editorSideCollapsed);
    const currentViewMode = appState.settings.editorViewMode || 'split';
    const initialSideWidth = loadSavedSidePanelWidth();

    main.innerHTML = `
      <div id="editorShell" class="editor-shell ${appState.mobileMetaCollapsed ? 'mobile-meta-collapsed' : ''}">
        <!-- Barra Compacta Recolhível (visível apenas no mobile <= 900px) -->
        <div class="mobile-meta-bar">
          <div class="mobile-meta-summary">
            <span id="mobileMetaTitle" class="mobile-meta-title">${escapeHtml((d.title || '').trim() || 'Nova cifra')}</span>
            <span id="mobileMetaKey" class="tag-pill key-pill">${escapeHtml((d.key || 'C').trim())}</span>
          </div>
          <button
            type="button"
            id="btnToggleMobileMeta"
            class="mobile-meta-toggle-btn"
            aria-expanded="${!appState.mobileMetaCollapsed}"
            title="Recolher ou expandir painel de controles"
          >
            ${icon(appState.mobileMetaCollapsed ? 'chevronDown' : 'chevronUp', 14)}
            <span>${appState.mobileMetaCollapsed ? 'Mostrar controles' : 'Ocultar controles'}</span>
          </button>
        </div>

        <!-- Barra Superior Fina do Editor (1 linha: Modo, Layout, Desfazer, Linhas, Painel Direito) -->
        <div class="editor-slim-topbar">
          <div class="editor-slim-group">
            <div class="editor-mode-switch" role="tablist" aria-label="Modo do editor">
              <button type="button" id="btnModeText" class="editor-mode-btn ${appState.c2c.mode === 'text' ? 'active' : ''}" role="tab" aria-selected="${appState.c2c.mode === 'text'}">
                ${icon('edit', 13)}
                <span>Digitar Texto</span>
              </button>
              <button type="button" id="btnModeClick" class="editor-mode-btn ${appState.c2c.mode === 'click' ? 'active' : ''}" role="tab" aria-selected="${appState.c2c.mode === 'click'}">
                ${icon('pointer', 13)}
                <span>Posicionar Acordes</span>
              </button>
            </div>

            <button type="button" id="btnC2cUndo" class="btn btn-secondary btn-sm ${appState.c2c.mode === 'click' ? '' : 'hidden'}" title="Desfazer última alteração de acorde (Ctrl+Z)" ${appState.c2c.undoStack.length ? '' : 'disabled'}>
              ${icon('undo', 13)}
              <span>Desfazer</span>
            </button>
          </div>

          <div class="editor-slim-group">
            <div id="editorViewSwitch" class="editor-view-switch" role="group" aria-label="Modo de visualização do editor">
              <button type="button" class="editor-view-btn ${currentViewMode === 'editor' ? 'active' : ''}" data-view-mode="editor" title="Expandir apenas o editor">
                ${icon('edit', 12)}
                <span>Editar</span>
              </button>
              <button type="button" class="editor-view-btn ${currentViewMode === 'split' ? 'active' : ''}" data-view-mode="split" title="Editor e Pré-visualização lado a lado">
                <span>Editar/Preview</span>
              </button>
              <button type="button" class="editor-view-btn ${currentViewMode === 'preview' ? 'active' : ''}" data-view-mode="preview" title="Centralizar apenas a folha A4">
                ${icon('eye', 12)}
                <span>Preview</span>
              </button>
            </div>

            <span id="editorStats" style="font-size:0.72rem;color:var(--text-subtle);white-space:nowrap">0 linhas</span>
            <button type="button" id="btnClearEditor" class="text-link-danger" title="Limpar editor para nova cifra">Limpar</button>

            <button
              type="button"
              id="btnToggleEditorPanel"
              class="btn btn-secondary btn-sm"
              title="${isSideCollapsed ? 'Expandir painel direito de controles' : 'Recolher painel direito de controles'}"
              aria-expanded="${!isSideCollapsed}"
            >
              ${icon(isSideCollapsed ? 'panelLeftClose' : 'panelLeftOpen', 14)}
              <span class="hide-sm">${isSideCollapsed ? 'Mostrar painel' : 'Ocultar painel'}</span>
            </button>
          </div>
        </div>

        <!-- Abas Mobile (Editar Cifra | Visualizar PDF) -->
        <div class="editor-mobile-tabs">
          <button type="button" id="tabBtnEditor" class="mobile-tab-btn ${appState.editorMobileTab === 'editor' ? 'active' : ''}">
            ${icon('edit', 15)}
            <span>Editar Cifra</span>
          </button>
          <button type="button" id="tabBtnPreview" class="mobile-tab-btn ${appState.editorMobileTab === 'preview' ? 'active' : ''}">
            ${icon('eye', 15)}
            <span>Visualizar PDF</span>
          </button>
        </div>

        <!-- Corpo do Estúdio: Editor/Preview à esquerda/centro + Alça + Painel Lateral de Controles à direita -->
        <div id="editorStudioBody" class="editor-studio-body">
          <!-- Workspace Split-Screen: Editor à esquerda | Folha A4 à direita -->
          <div id="editorWorkspace" class="editor-workspace ${currentViewMode === 'editor' ? 'view-editor-only' : currentViewMode === 'preview' ? 'view-preview-only' : ''}">
            <section id="editorPane" class="editor-pane ${appState.editorMobileTab === 'preview' ? 'mobile-hidden' : ''}">
              <!-- Dica contextual do modo clique -->
              <div id="c2cHelpBanner" class="c2c-help-banner ${appState.c2c.mode === 'click' ? '' : 'hidden'}">
                <span id="c2cHelpText">Clique sobre qualquer sílaba ou espaço para posicionar o acorde. Duplo clique em um acorde para editá-lo.</span>
              </div>

              <!-- Modo 1: Textarea tradicional em altura máxima -->
              <div id="editorTextWrap" class="editor-textarea-wrap ${appState.c2c.mode === 'click' ? 'hidden' : ''}">
                <div id="lineNumbers" class="line-numbers" aria-hidden="true">1</div>
                <textarea
                  id="chordEditor"
                  class="chord-textarea"
                  spellcheck="false"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="off"
                  placeholder="Digite ou cole sua cifra aqui. Coloque os acordes na linha acima da letra usando espaços para alinhar..."
                ></textarea>
              </div>

              <!-- Modo 2: Superfície interativa Click-to-Chord em altura máxima -->
              <div id="c2cSurface" class="c2c-surface ${appState.c2c.mode === 'click' ? '' : 'hidden'}"></div>
            </section>

            <section id="previewPane" class="preview-pane ${appState.editorMobileTab === 'editor' ? 'mobile-hidden' : ''}">
              <div class="preview-pane-header">
                <div class="pane-header-left">
                  ${icon('eye', 14)}
                  <h2 class="pane-title">Pré-visualização</h2>
                  <span class="badge-pdf-ready">Pronto para PDF</span>
                </div>
                <div style="display:flex;align-items:center;gap:0.55rem">
                  <span class="pane-hint hide-sm">Formato A4 • Alinhamento fiel</span>
                  <button type="button" id="btnPreviewPrint" class="btn btn-ghost btn-sm" title="Imprimir diretamente">
                    ${icon('printer', 14)}
                  </button>
                </div>
              </div>

              <div class="preview-canvas">
                <article id="a4Sheet" class="a4-sheet">
                  <header class="a4-header">
                    <div style="min-width:0;flex:1">
                      <h1 id="previewTitle" class="a4-title"></h1>
                      <p id="previewArtist" class="a4-artist"></p>
                    </div>
                    <div class="a4-key-badge">
                      <span>Tom:</span>
                      <strong id="previewKey" style="color:${escapeHtml(d.chordColor || DEFAULT_COLOR)}"></strong>
                    </div>
                  </header>
                  <div id="previewBody" class="chord-sheet-content"></div>
                </article>
              </div>
            </section>
          </div>

          <!-- Alça de Redimensionamento Horizontal do Painel Lateral Direito -->
          <div
            id="editorSideResizer"
            class="editor-side-resizer ${isSideCollapsed ? 'is-hidden' : ''}"
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar painel lateral direito"
            aria-valuemin="${SIDE_PANEL_MIN_WIDTH}"
            aria-valuemax="${SIDE_PANEL_MAX_WIDTH}"
            aria-valuenow="${initialSideWidth}"
            title="Arraste para redimensionar • Duplo clique para restaurar (${SIDE_PANEL_DEFAULT_WIDTH}px)"
          ></div>

          <!-- Painel Lateral Direito: Metadados, Ações, Seções e Paleta de Acordes -->
          <aside id="editorSidePanel" class="editor-side-panel ${isSideCollapsed ? 'is-collapsed' : ''}" style="--editor-side-width:${initialSideWidth}px" aria-label="Controles e paleta do editor">
            <!-- Bloco 1: Dados da Música e Aparência -->
            <div class="side-panel-section">
              <div class="side-panel-heading">
                <span>Dados da Música</span>
              </div>

              <div class="meta-field">
                <label for="inputTitle" class="meta-field-label">Título</label>
                <input id="inputTitle" type="text" placeholder="Nome da música ou medley..." value="${escapeHtml(d.title || '')}" />
              </div>

              <div class="meta-field">
                <label for="inputArtist" class="meta-field-label">Artista</label>
                <input id="inputArtist" type="text" placeholder="Cantor / Banda" value="${escapeHtml(d.artist || '')}" />
              </div>

              <div class="side-panel-meta-row">
                <div class="transpose-field">
                  <button type="button" id="btnTransposeDown" class="transpose-step-btn" title="Descer meio tom (-1)">−</button>
                  <div class="transpose-input-wrap">
                    <span>Tom</span>
                    <input id="inputKey" type="text" maxlength="5" value="${escapeHtml(d.key || 'C')}" aria-label="Tom da música" />
                  </div>
                  <button type="button" id="btnTransposeUp" class="transpose-step-btn" title="Subir meio tom (+1)">+</button>
                </div>

                <div class="fontsize-pill" title="Tamanho da fonte na folha (pt)">
                  ${icon('type', 14)}
                  <input id="inputFontSize" type="number" step="0.5" min="7" max="20" value="${escapeHtml(d.fontSize || 10.5)}" aria-label="Tamanho da fonte em pt" />
                  <span>pt</span>
                </div>

                <label for="inputColor" class="color-pill" title="Cor de destaque dos acordes">
                  <span id="colorSwatchPreview" class="color-swatch" style="background-color:${escapeHtml(d.chordColor || DEFAULT_COLOR)}"></span>
                  <span class="color-pill-label">Cor</span>
                  <input id="inputColor" type="color" value="${escapeHtml(d.chordColor || DEFAULT_COLOR)}" class="sr-only" />
                </label>
              </div>
            </div>

            <!-- Bloco 2: Ações da Cifra -->
            <div class="side-panel-section">
              <div class="side-panel-heading">
                <span>Ações</span>
              </div>

              <button type="button" id="btnExportPdf" class="btn btn-primary" style="width:100%">
                ${icon('fileDown', 15)}
                <span>Salvar em PDF</span>
              </button>

              <div class="side-panel-actions-grid">
                <button type="button" id="btnSaveToLibrary" class="btn btn-soft btn-sm" style="grid-column:1/-1;justify-content:center" title="Salvar ou atualizar esta cifra no Catálogo (localStorage)">
                  ${icon('save', 14)}
                  <span>Salvar no Catálogo</span>
                </button>

                <button type="button" id="btnOpenCatalog" class="btn btn-secondary btn-sm">
                  ${icon('library', 14)}
                  <span>Catálogo</span>
                  <span id="savedCountBadge" class="pill-count">${allSongs.length}</span>
                </button>

                <button type="button" id="btnEditorNewSong" class="btn btn-secondary btn-sm" title="Limpar o editor e iniciar uma nova cifra do zero">
                  ${icon('filePlus', 14)}
                  <span>Nova Cifra</span>
                </button>

                <button type="button" id="btnDuplicateCurrent" class="btn btn-secondary btn-sm" style="grid-column:1/-1;justify-content:center" title="Criar uma cópia independente desta cifra e abrir no editor">
                  ${icon('copy', 14)}
                  <span>Duplicar</span>
                </button>

                <button type="button" id="btnSendToMobile" class="btn btn-secondary btn-sm" style="grid-column:1/-1;justify-content:center" title="Gerar QR Code e link para abrir esta cifra no celular">
                  ${icon('qrCode', 14)}
                  <span>Enviar para celular</span>
                </button>

                <button type="button" id="btnDeleteCurrentSong" class="btn btn-delete-subtle btn-sm ${isSavedInCatalog ? '' : 'hidden'}" style="grid-column:1/-1;justify-content:center" title="Excluir esta cifra do Catálogo">
                  ${icon('trash', 14)}
                  <span>Excluir cifra</span>
                </button>
              </div>
            </div>

            <!-- Bloco 3: Inserir Seção -->
            <div class="side-panel-section">
              <div class="side-panel-heading">
                <span>Inserir seção</span>
              </div>
              <div class="side-panel-tags">
                <button type="button" class="quick-tag-btn" data-insert="[Intro] ">[Intro]</button>
                <button type="button" class="quick-tag-btn" data-insert="[Verso]&#10;">[Verso]</button>
                <button type="button" class="quick-tag-btn" data-insert="[Refrão]&#10;">[Refrão]</button>
                <button type="button" class="quick-tag-btn" data-insert="[Ponte]&#10;">[Ponte]</button>
              </div>
            </div>

            <!-- Bloco 4: Paleta de Acordes -->
            <div class="side-panel-section">
              <div id="chordPalettePanel" class="chord-palette-panel ${appState.c2c.paletteCollapsed ? 'is-collapsed' : ''}">
                <div class="chord-palette-header">
                  <div class="chord-palette-title-group">
                    <span class="chord-palette-title">Paleta de Acordes</span>
                    <span id="c2cActiveBadge" class="chord-active-badge"></span>
                  </div>
                  <div class="chord-palette-tools">
                    <button type="button" id="btnC2cEraser" class="btn btn-secondary btn-sm" title="Remover acordes clicando sobre eles">
                      ${icon('eraser', 13)}
                      <span>Borracha</span>
                    </button>
                    <button type="button" id="btnC2cTogglePalette" class="btn btn-ghost btn-sm" title="Recolher ou expandir paleta de acordes">
                      ${icon(appState.c2c.paletteCollapsed ? 'chevronDown' : 'chevronUp', 13)}
                    </button>
                    <button type="button" id="btnC2cExit" class="btn btn-ghost btn-sm ${appState.c2c.mode === 'click' ? '' : 'hidden'}" title="Voltar para edição de texto (Esc)">
                      ${icon('x', 13)}
                    </button>
                  </div>
                </div>

                <div class="chord-palette-body">
                  <div class="chord-palette-tabs-row">
                    <div class="chord-palette-tabs" id="c2cPaletteTabs" role="tablist">
                      <button type="button" class="palette-tab-btn" data-palette-tab="major">Maiores</button>
                      <button type="button" class="palette-tab-btn" data-palette-tab="minor">Menores</button>
                      <button type="button" class="palette-tab-btn" data-palette-tab="dim">Dim / Meio-dim</button>
                      <button type="button" class="palette-tab-btn" data-palette-tab="ext">Extensões</button>
                      <button type="button" class="palette-tab-btn" data-palette-tab="harmonic">Campo Harmônico</button>
                    </div>
                  </div>

                  <div class="custom-chord-row">
                    <!-- Linha 1: Input + Botão Usar em 100% da largura -->
                    <form id="c2cCustomForm" class="custom-chord-form">
                      <input type="text" id="c2cCustomInput" class="custom-chord-input" placeholder="+ Outro (ex: Bb/D)" autocomplete="off" />
                      <button type="submit" class="btn btn-soft btn-sm">Usar</button>
                    </form>

                    <!-- Linha 2: Acordes Recorrentes em bloco próprio abaixo do input -->
                    <div id="c2cRecurrentBlock" class="c2c-recurrent-block hidden">
                      <span class="chord-builder-label">Acordes da música (arraste p/ ordenar):</span>
                      <div id="c2cRecurrentList" class="c2c-recurrent-list" aria-label="Acordes recorrentes da música (arraste para reordenar)"></div>
                    </div>
                  </div>

                  <!-- Linha 3: Conteúdo da categoria / Campo Harmônico em grade fixa -->
                  <div id="c2cPaletteContent"></div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;

    const elTitle = document.getElementById('inputTitle');
    const elArtist = document.getElementById('inputArtist');
    const elKey = document.getElementById('inputKey');
    const elFontSize = document.getElementById('inputFontSize');
    const elColor = document.getElementById('inputColor');
    const elSwatch = document.getElementById('colorSwatchPreview');
    const elEditor = document.getElementById('chordEditor');
    const elLineNumbers = document.getElementById('lineNumbers');
    const elStats = document.getElementById('editorStats');
    const elPreviewTitle = document.getElementById('previewTitle');
    const elPreviewArtist = document.getElementById('previewArtist');
    const elPreviewKey = document.getElementById('previewKey');
    const elPreviewBody = document.getElementById('previewBody');

    elEditor.value = d.content || '';

    const updatePreview = () => {
      const state = appState.editorDraft;
      elPreviewTitle.textContent = (state.title || '').trim() || 'Sem Título';
      const hasArtist = Boolean((state.artist || '').trim());
      elPreviewArtist.textContent = hasArtist ? state.artist.trim() : '';
      elPreviewArtist.style.display = hasArtist ? 'block' : 'none';

      const color = state.chordColor || DEFAULT_COLOR;
      elPreviewKey.textContent = (state.key || '').trim() || '—';
      elPreviewKey.style.color = color;
      elPreviewBody.style.fontSize = `${state.fontSize || 10.5}pt`;
      elPreviewBody.innerHTML = renderChordSheetHtml(state.content || '', color, false);

      const elMobileTitle = document.getElementById('mobileMetaTitle');
      const elMobileKey = document.getElementById('mobileMetaKey');
      if (elMobileTitle) elMobileTitle.textContent = (state.title || '').trim() || 'Nova cifra';
      if (elMobileKey) elMobileKey.textContent = (state.key || '').trim() || '—';

      const lines = (state.content || '').split('\n');
      elStats.textContent = `${lines.length} ${lines.length === 1 ? 'linha' : 'linhas'}`;
      elLineNumbers.innerHTML = lines.map((_, idx) => idx + 1).join('<br>');

      global.store.saveEditorDraft(state);
    };

    // =======================================================================
    // CONTROLADOR INTERATIVO: PALETA DE ACORDES & MODO POSICIONAR ACORDES
    // =======================================================================
    const btnModeText = document.getElementById('btnModeText');
    const btnModeClick = document.getElementById('btnModeClick');
    const btnC2cUndo = document.getElementById('btnC2cUndo');
    const elPalettePanel = document.getElementById('chordPalettePanel');
    const elActiveBadge = document.getElementById('c2cActiveBadge');
    const btnC2cEraser = document.getElementById('btnC2cEraser');
    const btnC2cTogglePalette = document.getElementById('btnC2cTogglePalette');
    const btnC2cExit = document.getElementById('btnC2cExit');
    const elPaletteTabs = document.getElementById('c2cPaletteTabs');
    const elPaletteContent = document.getElementById('c2cPaletteContent');
    const elCustomForm = document.getElementById('c2cCustomForm');
    const elCustomInput = document.getElementById('c2cCustomInput');
    const elRecurrentBlock = document.getElementById('c2cRecurrentBlock');
    const elRecurrentList = document.getElementById('c2cRecurrentList');
    const elHelpBanner = document.getElementById('c2cHelpBanner');
    const elHelpText = document.getElementById('c2cHelpText');
    const elTextWrap = document.getElementById('editorTextWrap');
    const elC2cSurface = document.getElementById('c2cSurface');

    const getCurrentRecurrentChords = () => {
      if (!Array.isArray(appState.editorDraft.acordesRecorrentes)) {
        appState.editorDraft.acordesRecorrentes = [];
      }
      return appState.editorDraft.acordesRecorrentes;
    };

    const persistRecurrentChords = (nextList) => {
      appState.editorDraft.acordesRecorrentes = [...nextList];
      global.store.saveEditorDraft(appState.editorDraft);
      if (appState.editorDraft.id) {
        global.store.updateSongRecurrentChords(appState.editorDraft.id, appState.editorDraft.acordesRecorrentes);
      }
    };

    let draggedRecurrentIdx = null;

    const clearRecurrentDragClasses = () => {
      elRecurrentList?.querySelectorAll('.c2c-recurrent-chip').forEach((chip) => {
        chip.classList.remove('is-dragging', 'drag-over-before', 'drag-over-after');
      });
    };

    const renderRecurrentList = () => {
      if (!elRecurrentList) return;
      const list = getCurrentRecurrentChords();
      const activeChord = appState.c2c.activeTool === 'stamp' ? appState.c2c.activeChord : '';

      if (!list.length) {
        elRecurrentList.innerHTML = '';
        elRecurrentBlock?.classList.add('hidden');
        return;
      }

      elRecurrentBlock?.classList.remove('hidden');

      elRecurrentList.innerHTML = list
        .map(
          (c, idx) => `
          <span
            class="c2c-recurrent-chip ${activeChord === c ? 'active' : ''}"
            draggable="true"
            data-recurrent-idx="${idx}"
            data-recurrent-val="${escapeHtml(c)}"
            title="Clique para selecionar • Arraste para reordenar"
          >
            <button type="button" class="c2c-recurrent-pick" data-recurrent-pick="${escapeHtml(c)}" title="Selecionar ${escapeHtml(c)}">${escapeHtml(c)}</button>
            <button type="button" class="c2c-recurrent-remove" data-recurrent-remove="${escapeHtml(c)}" title="Remover ${escapeHtml(c)} da lista" aria-label="Remover ${escapeHtml(c)}">&times;</button>
          </span>`
        )
        .join('');

      elRecurrentList.querySelectorAll('[data-recurrent-pick]').forEach((btn) => {
        btn.addEventListener('click', () => selectChord(btn.dataset.recurrentPick));
      });

      elRecurrentList.querySelectorAll('[data-recurrent-remove]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          removeRecurrentChord(btn.dataset.recurrentRemove);
        });
      });

      elRecurrentList.querySelectorAll('.c2c-recurrent-chip').forEach((chip) => {
        const idx = Number(chip.dataset.recurrentIdx);

        chip.addEventListener('dragstart', (e) => {
          if (e.target && e.target.closest && e.target.closest('.c2c-recurrent-remove')) {
            e.preventDefault();
            return;
          }
          draggedRecurrentIdx = idx;
          chip.classList.add('is-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
          }
        });

        chip.addEventListener('dragover', (e) => {
          if (draggedRecurrentIdx === null || draggedRecurrentIdx === idx) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          const rect = chip.getBoundingClientRect();
          const isAfter = e.clientX > rect.left + rect.width / 2;
          chip.classList.toggle('drag-over-before', !isAfter);
          chip.classList.toggle('drag-over-after', isAfter);
        });

        chip.addEventListener('dragleave', () => {
          chip.classList.remove('drag-over-before', 'drag-over-after');
        });

        chip.addEventListener('drop', (e) => {
          e.preventDefault();
          const fromIdx =
            draggedRecurrentIdx !== null
              ? draggedRecurrentIdx
              : Number(e.dataTransfer?.getData('text/plain'));
          const rect = chip.getBoundingClientRect();
          const isAfter = e.clientX > rect.left + rect.width / 2;
          clearRecurrentDragClasses();
          draggedRecurrentIdx = null;
          if (isNaN(fromIdx) || fromIdx < 0 || fromIdx === idx) return;

          const current = [...getCurrentRecurrentChords()];
          if (fromIdx >= current.length) return;
          const [moved] = current.splice(fromIdx, 1);
          let targetIdx = idx;
          if (fromIdx < idx) targetIdx -= 1;
          if (isAfter) targetIdx += 1;
          targetIdx = Math.max(0, Math.min(current.length, targetIdx));
          current.splice(targetIdx, 0, moved);

          persistRecurrentChords(current);
          renderRecurrentList();
        });

        chip.addEventListener('dragend', () => {
          draggedRecurrentIdx = null;
          clearRecurrentDragClasses();
        });
      });
    };

    const addRecurrentChord = (chord) => {
      const clean = String(chord || '').trim();
      if (!clean) return;
      const list = getCurrentRecurrentChords();
      if (list.includes(clean)) return; // Sem duplicatas e sem alterar a ordem existente
      persistRecurrentChords([...list, clean]);
      renderRecurrentList();
    };

    const removeRecurrentChord = (chord) => {
      const list = getCurrentRecurrentChords();
      const next = list.filter((c) => c !== chord);
      persistRecurrentChords(next);
      renderRecurrentList();
    };

    const updateUndoButton = () => {
      if (!btnC2cUndo) return;
      btnC2cUndo.classList.toggle('hidden', appState.c2c.mode !== 'click');
      btnC2cUndo.disabled = appState.c2c.undoStack.length === 0;
    };

    const pushC2cUndo = (prevContent) => {
      appState.c2c.undoStack.push(prevContent);
      if (appState.c2c.undoStack.length > 50) {
        appState.c2c.undoStack.shift();
      }
      updateUndoButton();
    };

    const selectChord = (chord) => {
      const clean = String(chord || '').trim();
      if (!clean) return;
      appState.c2c.activeChord = clean;
      appState.c2c.activeTool = 'stamp';
      if (appState.c2c.mode !== 'click') {
        setEditorMode('click');
        return;
      }
      renderPaletteUI();
      updateSurfaceToolState();
    };

    const updateSurfaceToolState = () => {
      if (!elC2cSurface) return;
      elC2cSurface.classList.toggle('tool-stamp', appState.c2c.activeTool === 'stamp' && Boolean(appState.c2c.activeChord));
      elC2cSurface.classList.toggle('tool-eraser', appState.c2c.activeTool === 'eraser');

      if (elActiveBadge) {
        elActiveBadge.classList.remove('is-eraser', 'is-idle');
        if (appState.c2c.activeTool === 'eraser') {
          elActiveBadge.classList.add('is-eraser');
          elActiveBadge.textContent = 'Borracha ativa';
        } else if (appState.c2c.activeTool === 'stamp' && appState.c2c.activeChord) {
          elActiveBadge.textContent = `Ativo: ${appState.c2c.activeChord}`;
        } else {
          elActiveBadge.classList.add('is-idle');
          elActiveBadge.textContent = 'Selecione um acorde';
        }
      }

      if (btnC2cEraser) {
        btnC2cEraser.classList.toggle('btn-eraser-active', appState.c2c.activeTool === 'eraser');
      }

      if (elHelpText) {
        if (appState.c2c.activeTool === 'eraser') {
          elHelpText.textContent = 'Modo Borracha: clique sobre qualquer acorde existente para removê-lo mantendo o alinhamento.';
        } else if (appState.c2c.activeChord) {
          elHelpText.textContent = `Clique em qualquer sílaba para posicionar "${appState.c2c.activeChord}" ou sobre um acorde para substituir. Duplo clique edita o acorde.`;
        } else {
          elHelpText.textContent = 'Escolha um acorde na paleta acima para posicionar na letra. Duplo clique em um acorde existente para editar.';
        }
      }
    };

    const renderPaletteUI = () => {
      if (!elPaletteContent || !elPaletteTabs) return;
      const tab = appState.c2c.activeTab;
      const activeChord = appState.c2c.activeTool === 'stamp' ? appState.c2c.activeChord : '';

      elPaletteTabs.querySelectorAll('[data-palette-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.paletteTab === tab);
      });

      const renderChordButtons = (chords) => {
        if (!chords.length) {
          return '<span style="font-size:0.74rem;color:var(--text-subtle)">Nenhum acorde recente ainda. Selecione na paleta ou digite em "+ Outro".</span>';
        }
        return `<div class="chord-chips-grid">${chords
          .map(
            (c) =>
              `<button type="button" class="chord-palette-btn ${activeChord === c ? 'active' : ''}" data-pick-chord="${escapeHtml(c)}">${escapeHtml(c)}</button>`
          )
          .join('')}</div>`;
      };

      if (tab === 'major') {
        elPaletteContent.innerHTML = renderChordButtons(CHORD_PALETTE.major);
      } else if (tab === 'minor') {
        elPaletteContent.innerHTML = renderChordButtons(CHORD_PALETTE.minor);
      } else if (tab === 'dim') {
        elPaletteContent.innerHTML = renderChordButtons(CHORD_PALETTE.dim);
      } else if (tab === 'ext') {
        const root = appState.c2c.builderRoot || 'C';
        const quality = appState.c2c.builderQuality === 'minor' ? 'minor' : 'major';
        const modifiers = quality === 'minor' ? CHORD_PALETTE.extMinorModifiers : CHORD_PALETTE.extMajorModifiers;

        elPaletteContent.innerHTML = `
          <div class="chord-builder-row">
            <div class="chord-builder-group">
              <span class="chord-builder-label">Nota base:</span>
              <div class="chord-chips-grid">
                ${CHORD_PALETTE.extRoots
                  .map(
                    (r) =>
                      `<button type="button" class="chord-palette-btn ${root === r ? 'active' : ''}" data-builder-root="${escapeHtml(r)}">${escapeHtml(r)}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="chord-builder-group">
              <span class="chord-builder-label">Tipo:</span>
              <div class="chord-quality-switch" role="group" aria-label="Qualidade do acorde">
                <button type="button" class="chord-quality-btn ${quality === 'major' ? 'active' : ''}" data-builder-quality="major">Maior</button>
                <button type="button" class="chord-quality-btn ${quality === 'minor' ? 'active' : ''}" data-builder-quality="minor">Menor (m)</button>
              </div>
            </div>
            <div class="chord-builder-group">
              <span class="chord-builder-label">Extensão:</span>
              <div class="chord-chips-grid">
                ${modifiers
                  .map((mod) => {
                    const built = root + mod;
                    return `<button type="button" class="chord-palette-btn ${activeChord === built ? 'active' : ''}" data-builder-mod="${escapeHtml(mod)}" title="Montar ${escapeHtml(built)}">${escapeHtml(mod)}</button>`;
                  })
                  .join('')}
              </div>
            </div>
          </div>`;
      } else {
        // Campo Harmônico dinâmico baseado no Tom atual, sempre em grade uniforme e ordem fixa (I -> VII)
        const field = getHarmonicField(appState.editorDraft?.key || 'C');
        elPaletteContent.innerHTML = `
          <div class="harmonic-field-wrap">
            <div class="harmonic-field-group">
              <span class="chord-builder-label">Tom ${escapeHtml(field.label)} • Tríades:</span>
              <div class="harmonic-field-grid">
                ${field.triads
                  .map(
                    (item) =>
                      `<button type="button" class="harmonic-degree-btn ${activeChord === item.chord ? 'active' : ''}" data-pick-chord="${escapeHtml(item.chord)}" title="Grau ${escapeHtml(item.degree)} — ${escapeHtml(item.chord)}"><small>${escapeHtml(item.degree)}</small><span>${escapeHtml(item.chord)}</span></button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="harmonic-field-group">
              <span class="chord-builder-label">Tétrades:</span>
              <div class="harmonic-field-grid">
                ${field.tetrads
                  .map(
                    (item) =>
                      `<button type="button" class="harmonic-degree-btn ${activeChord === item.chord ? 'active' : ''}" data-pick-chord="${escapeHtml(item.chord)}" title="Grau ${escapeHtml(item.degree)} — ${escapeHtml(item.chord)}"><small>${escapeHtml(item.degree)}</small><span>${escapeHtml(item.chord)}</span></button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>`;
      }

      elPaletteContent.querySelectorAll('[data-pick-chord]').forEach((btn) => {
        btn.addEventListener('click', () => selectChord(btn.dataset.pickChord));
      });

      elPaletteContent.querySelectorAll('[data-builder-root]').forEach((btn) => {
        btn.addEventListener('click', () => {
          appState.c2c.builderRoot = btn.dataset.builderRoot;
          const chord = appState.c2c.builderQuality === 'minor' ? `${btn.dataset.builderRoot}m` : btn.dataset.builderRoot;
          selectChord(chord);
        });
      });

      elPaletteContent.querySelectorAll('[data-builder-quality]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const q = btn.dataset.builderQuality === 'minor' ? 'minor' : 'major';
          appState.c2c.builderQuality = q;
          const root = appState.c2c.builderRoot || 'C';
          selectChord(q === 'minor' ? `${root}m` : root);
        });
      });

      elPaletteContent.querySelectorAll('[data-builder-mod]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const root = appState.c2c.builderRoot || 'C';
          selectChord(root + btn.dataset.builderMod);
        });
      });

      renderRecurrentList();
      updateSurfaceToolState();
    };

    const commitC2cContent = (newContent, recordUndo = true) => {
      if (newContent === appState.editorDraft.content) return;
      if (recordUndo) {
        pushC2cUndo(appState.editorDraft.content || '');
      }
      appState.editorDraft.content = newContent;
      elEditor.value = newContent;
      updatePreview();
      renderClickSurface();
    };

    const openInlineEditChordModal = (lineIdx, tokStart, tokEnd, currentChord) => {
      global.ModalUtils.openModal({
        title: 'Editar Acorde',
        subtitle: 'Altere o texto do acorde ou deixe vazio para remover mantendo o alinhamento',
        iconName: 'edit',
        bodyHtml: `
          <form id="inlineChordEditForm" class="form-group">
            <label class="form-label" for="inlineChordInput">Acorde</label>
            <input id="inlineChordInput" class="form-control" style="font-family:'JetBrains Mono',monospace;font-weight:700" type="text" value="${escapeHtml(currentChord)}" autocomplete="off" />
          </form>
        `,
        footerHtml: `
          <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
          <button type="button" class="btn btn-primary" id="btnConfirmInlineChord">Aplicar</button>
        `,
        onMount(dialog, close) {
          const input = dialog.querySelector('#inlineChordInput');
          input.focus();
          input.select();

          const apply = () => {
            const nextVal = input.value.trim();
            const updated = applyClickReplaceChord(
              appState.editorDraft.content || '',
              lineIdx,
              tokStart,
              tokEnd,
              nextVal
            );
            close();
            if (nextVal) addRecurrentChord(nextVal);
            commitC2cContent(updated, true);
            showToast(nextVal ? `Acorde atualizado para ${nextVal}` : 'Acorde removido.');
          };

          dialog.querySelector('#btnConfirmInlineChord')?.addEventListener('click', apply);
          dialog.querySelector('#inlineChordEditForm')?.addEventListener('submit', (e) => {
            e.preventDefault();
            apply();
          });
        },
      });
    };

    let activeGhostEl = null;
    const clearGhost = () => {
      if (activeGhostEl) {
        activeGhostEl.remove();
        activeGhostEl = null;
      }
    };

    const showGhostAt = (lineEl, col) => {
      clearGhost();
      if (appState.c2c.activeTool !== 'stamp' || !appState.c2c.activeChord) return;
      const ghost = document.createElement('span');
      ghost.className = 'c2c-ghost';
      ghost.style.left = `${col}ch`;
      ghost.textContent = appState.c2c.activeChord;
      lineEl.appendChild(ghost);
      activeGhostEl = ghost;
    };

    const renderClickSurface = () => {
      if (!elC2cSurface || appState.c2c.mode !== 'click') return;
      clearGhost();

      const scrollTop = elC2cSurface.scrollTop;
      const scrollLeft = elC2cSurface.scrollLeft;
      const rawContent = String(appState.editorDraft?.content || '').replace(/\r\n?/g, '\n');
      const lines = rawContent.split('\n');
      const chordColor = appState.editorDraft?.chordColor || DEFAULT_COLOR;

      if (!rawContent.trim()) {
        elC2cSurface.innerHTML = `
          <div style="text-align:center;padding:2.5rem 1rem;font-family:'Inter',sans-serif;color:var(--text-muted)">
            <p style="margin:0 0 0.75rem;font-size:0.86rem">Cole ou digite a letra da música no modo <strong>Digitar Texto</strong> primeiro, ou clique abaixo para inserir acordes na linha 1.</p>
            <div class="c2c-empty-line" data-line="0" style="display:inline-block;border:1px dashed var(--border-strong);padding:0.25rem 0.5rem;border-radius:8px;font-family:'JetBrains Mono',monospace">
              ${Array.from({ length: 32 }, (_, c) => `<span class="c2c-char" data-line="0" data-col="${c}"> </span>`).join('')}
            </div>
          </div>`;
      } else {
        const html = lines
          .map((line, idx) => {
            const { info, spans } = getChordTokensWithSpans(line);

            if (info.isEmpty) {
              const pad = Array.from({ length: 36 }, (_, c) => `<span class="c2c-char" data-line="${idx}" data-col="${c}"> </span>`).join('');
              return `<div class="c2c-empty-line" data-line="${idx}">${pad}</div>`;
            }

            if (info.isChordLine) {
              const partsHtml = spans
                .map((sp) => {
                  if (sp.isSection) {
                    return `<span class="section-tag">${escapeHtml(sp.text)}</span>`;
                  }
                  if (sp.isChord) {
                    return `<span class="c2c-chord-token" style="color:${escapeHtml(chordColor)}" data-line="${idx}" data-start="${sp.start}" data-end="${sp.end}" data-chord="${escapeHtml(sp.text)}" title="Clique para substituir/apagar • Duplo clique para editar">${escapeHtml(sp.text)}</span>`;
                  }
                  return Array.from(sp.text)
                    .map((ch, offset) => `<span class="c2c-char" data-line="${idx}" data-col="${sp.start + offset}">${escapeHtml(ch)}</span>`)
                    .join('');
                })
                .join('');

              const tailStart = line.length;
              const tailPad = Array.from({ length: 14 }, (_, k) => `<span class="c2c-char" data-line="${idx}" data-col="${tailStart + k}"> </span>`).join('');
              return `<div class="c2c-chord-line" data-line="${idx}">${partsHtml}${tailPad}</div>`;
            }

            // Linha de seção isolada (ex: [Verso 1], [Refrão])
            if (info.sectionPrefix && !info.tokens.some((t) => !t.isSeparator)) {
              return `<div class="c2c-section-line" data-line="${idx}">${escapeHtml(info.cleanLine)}</div>`;
            }

            // Linha de letra: cada caractere clicável com índice de coluna exato + extensão clicável à direita
            const prevLen = idx > 0 ? lines[idx - 1].length : 0;
            const totalCols = Math.max(line.length + 10, prevLen + 4);
            let charsHtml = '';
            for (let c = 0; c < totalCols; c++) {
              const ch = c < line.length ? line[c] : ' ';
              charsHtml += `<span class="c2c-char" data-line="${idx}" data-col="${c}">${escapeHtml(ch)}</span>`;
            }
            return `<div class="c2c-lyric-line" data-line="${idx}">${charsHtml}</div>`;
          })
          .join('');

        elC2cSurface.innerHTML = html;
      }

      elC2cSurface.scrollTop = scrollTop;
      elC2cSurface.scrollLeft = scrollLeft;
      updateSurfaceToolState();
    };

    const setEditorMode = (nextMode) => {
      const m = nextMode === 'click' ? 'click' : 'text';
      appState.c2c.mode = m;
      const isClick = m === 'click';

      btnModeText?.classList.toggle('active', !isClick);
      btnModeText?.setAttribute('aria-selected', String(!isClick));
      btnModeClick?.classList.toggle('active', isClick);
      btnModeClick?.setAttribute('aria-selected', String(isClick));

      btnC2cExit?.classList.toggle('hidden', !isClick);
      elHelpBanner?.classList.toggle('hidden', !isClick);
      elTextWrap?.classList.toggle('hidden', isClick);
      elC2cSurface?.classList.toggle('hidden', !isClick);
      updateUndoButton();

      if (isClick) {
        if (!appState.c2c.activeChord) {
          appState.c2c.activeChord = (appState.editorDraft?.key || 'C').trim() || 'C';
        }
        renderPaletteUI();
        renderClickSurface();
      } else {
        clearGhost();
        renderPaletteUI();
        updateSurfaceToolState();
        elEditor.focus();
      }
    };

    const undoC2c = () => {
      if (!appState.c2c.undoStack.length) return;
      const previous = appState.c2c.undoStack.pop();
      updateUndoButton();
      commitC2cContent(previous, false);
      showToast('Alteração desfeita.');
    };

    // Eventos da Paleta e Alternância de Modos
    btnModeText?.addEventListener('click', () => setEditorMode('text'));
    btnModeClick?.addEventListener('click', () => setEditorMode('click'));
    btnC2cExit?.addEventListener('click', () => setEditorMode('text'));
    btnC2cUndo?.addEventListener('click', undoC2c);

    btnC2cEraser?.addEventListener('click', () => {
      appState.c2c.activeTool = appState.c2c.activeTool === 'eraser' ? 'stamp' : 'eraser';
      if (appState.c2c.activeTool === 'eraser' && appState.c2c.mode !== 'click') {
        setEditorMode('click');
        return;
      }
      renderPaletteUI();
      updateSurfaceToolState();
    });

    btnC2cTogglePalette?.addEventListener('click', () => {
      appState.c2c.paletteCollapsed = !appState.c2c.paletteCollapsed;
      elPalettePanel?.classList.toggle('is-collapsed', appState.c2c.paletteCollapsed);
      btnC2cTogglePalette.innerHTML = `${icon(appState.c2c.paletteCollapsed ? 'chevronDown' : 'chevronUp', 13)}`;
    });

    elPaletteTabs?.querySelectorAll('[data-palette-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.c2c.activeTab = btn.dataset.paletteTab;
        renderPaletteUI();
      });
    });

    elCustomForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (elCustomInput?.value || '').trim();
      if (!val) return;
      addRecurrentChord(val);
      selectChord(val);
      elCustomInput.value = '';
      showToast(`Acorde "${val}" pronto para posicionar!`);
    });

    // Delegação de eventos na superfície interativa (hover ghost, clique e duplo clique)
    elC2cSurface?.addEventListener('mouseover', (e) => {
      const charEl = e.target.closest('.c2c-char');
      if (charEl) {
        const lineEl = charEl.closest('[data-line]');
        const col = Number(charEl.dataset.col);
        if (lineEl && !isNaN(col)) {
          showGhostAt(lineEl, col);
          return;
        }
      }
      clearGhost();
    });

    elC2cSurface?.addEventListener('mouseleave', clearGhost);

    elC2cSurface?.addEventListener('click', (e) => {
      const chordEl = e.target.closest('.c2c-chord-token');
      if (chordEl) {
        const lineIdx = Number(chordEl.dataset.line);
        const start = Number(chordEl.dataset.start);
        const end = Number(chordEl.dataset.end);

        if (appState.c2c.activeTool === 'eraser') {
          const updated = applyClickEraseChord(appState.editorDraft.content || '', lineIdx, start, end);
          commitC2cContent(updated, true);
          return;
        }

        if (appState.c2c.activeTool === 'stamp' && appState.c2c.activeChord) {
          addRecurrentChord(appState.c2c.activeChord);
          const updated = applyClickReplaceChord(
            appState.editorDraft.content || '',
            lineIdx,
            start,
            end,
            appState.c2c.activeChord
          );
          commitC2cContent(updated, true);
        }
        return;
      }

      const charEl = e.target.closest('.c2c-char');
      if (charEl && appState.c2c.activeTool === 'stamp' && appState.c2c.activeChord) {
        const lineIdx = Number(charEl.dataset.line);
        const col = Number(charEl.dataset.col);
        addRecurrentChord(appState.c2c.activeChord);
        const updated = applyClickInsertChord(
          appState.editorDraft.content || '',
          lineIdx,
          col,
          appState.c2c.activeChord
        );
        commitC2cContent(updated, true);
      }
    });

    elC2cSurface?.addEventListener('dblclick', (e) => {
      const chordEl = e.target.closest('.c2c-chord-token');
      if (!chordEl) return;
      e.preventDefault();
      openInlineEditChordModal(
        Number(chordEl.dataset.line),
        Number(chordEl.dataset.start),
        Number(chordEl.dataset.end),
        chordEl.dataset.chord || ''
      );
    });

    // Atalhos de teclado no modo Posicionar Acordes: Esc sai do modo clique, Ctrl+Z desfaz
    detachEditorKeyHandler();
    activeEditorKeyHandler = (e) => {
      if (appState.page !== 'editor' || appState.c2c.mode !== 'click') return;
      if (document.querySelector('.modal-backdrop')) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        setEditorMode('text');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoC2c();
      }
    };
    document.addEventListener('keydown', activeEditorKeyHandler);

    const syncFromDraft = () => {
      const state = appState.editorDraft;
      elTitle.value = state.title || '';
      elArtist.value = state.artist || '';
      elKey.value = state.key || '';
      elFontSize.value = state.fontSize || 10.5;
      elColor.value = state.chordColor || DEFAULT_COLOR;
      elSwatch.style.backgroundColor = state.chordColor || DEFAULT_COLOR;
      elEditor.value = state.content || '';
      updatePreview();
      renderPaletteUI();
      updateSurfaceToolState();
      if (appState.c2c.mode === 'click') {
        renderClickSurface();
      }
    };

    elTitle.addEventListener('input', (e) => {
      appState.editorDraft.title = e.target.value;
      updatePreview();
    });
    elArtist.addEventListener('input', (e) => {
      appState.editorDraft.artist = e.target.value;
      updatePreview();
    });
    elKey.addEventListener('input', (e) => {
      appState.editorDraft.key = e.target.value;
      updatePreview();
      if (appState.c2c.activeTab === 'harmonic') {
        renderPaletteUI();
      }
    });
    elFontSize.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (!isNaN(val) && val >= 6 && val <= 28) {
        appState.editorDraft.fontSize = val;
        updatePreview();
      }
    });
    elColor.addEventListener('input', (e) => {
      appState.editorDraft.chordColor = e.target.value;
      elSwatch.style.backgroundColor = e.target.value;
      updatePreview();
      if (appState.c2c.mode === 'click') renderClickSurface();
    });
    elEditor.addEventListener('input', (e) => {
      appState.editorDraft.content = e.target.value;
      updatePreview();
    });
    elEditor.addEventListener('scroll', () => {
      elLineNumbers.scrollTop = elEditor.scrollTop;
    });
    elEditor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = elEditor.selectionStart;
        const end = elEditor.selectionEnd;
        elEditor.value = elEditor.value.substring(0, start) + '    ' + elEditor.value.substring(end);
        elEditor.selectionStart = elEditor.selectionEnd = start + 4;
        appState.editorDraft.content = elEditor.value;
        updatePreview();
      }
    });

    const doTranspose = (semi) => {
      const res = transposeContent(appState.editorDraft.content, appState.editorDraft.key, semi);
      appState.editorDraft.key = res.key;
      appState.editorDraft.content = res.content;
      syncFromDraft();
      showToast(`Tom alterado para ${res.key}`);
    };

    document.getElementById('btnTransposeDown').addEventListener('click', () => doTranspose(-1));
    document.getElementById('btnTransposeUp').addEventListener('click', () => doTranspose(1));

    document.getElementById('btnExportPdf').addEventListener('click', () => generateSongPdf(appState.editorDraft));
    document.getElementById('btnPreviewPrint').addEventListener('click', () => {
      printWithAutoTitle(appState.editorDraft.title, appState.editorDraft.key);
    });

    const btnDeleteCurrent = document.getElementById('btnDeleteCurrentSong');

    const updateDeleteButtonVisibility = async () => {
      if (!btnDeleteCurrent) return;
      const id = appState.editorDraft?.id;
      const exists = id ? Boolean(await global.store.getSong(id)) : false;
      btnDeleteCurrent.classList.toggle('hidden', !exists);
    };

    const resetTransientC2cState = (defaultKey) => {
      appState.c2c.undoStack = [];
      clearGhost();
      appState.c2c.activeChord = String(defaultKey || 'C').trim() || 'C';
      appState.c2c.activeTool = 'stamp';
      updateUndoButton();
    };

    const resetEditorToBlank = () => {
      appState.editorDraft = {
        id: null,
        title: '',
        artist: '',
        key: 'C',
        fontSize: appState.settings.fontSize || 10.5,
        chordColor: appState.settings.chordColor || DEFAULT_COLOR,
        content: '',
        acordesRecorrentes: [],
      };
      resetTransientC2cState('C');
      syncFromDraft();
      updateDeleteButtonVisibility();
    };

    // Salvar ou atualizar cifra diretamente no localStorage
    document.getElementById('btnSaveToLibrary').addEventListener('click', async () => {
      const saved = await global.store.saveSong(appState.editorDraft);
      appState.editorDraft = {
        id: saved.id,
        title: saved.title,
        artist: saved.artist,
        key: saved.key,
        fontSize: saved.fontSize,
        chordColor: saved.chordColor,
        content: saved.content,
        acordesRecorrentes: Array.isArray(saved.acordesRecorrentes) ? [...saved.acordesRecorrentes] : [],
      };
      await global.store.saveEditorDraft(appState.editorDraft);
      await updateDeleteButtonVisibility();
      await refreshSidebarBadges();
      showToast(
        saved._isUpdate ? `"${saved.title}" atualizada no Catálogo!` : `"${saved.title}" salva no Catálogo!`,
        'success'
      );
    });

    // Nova Cifra (em branco sem sobrescrever a anterior)
    document.getElementById('btnEditorNewSong').addEventListener('click', () => {
      resetEditorToBlank();
      elTitle.focus();
      showToast('Nova cifra em branco iniciada.');
    });

    // Duplicar cifra atual do editor -> gera novo ID, adiciona " (Cópia)", salva no localStorage e carrega no editor
    document.getElementById('btnDuplicateCurrent').addEventListener('click', async () => {
      const copy = await global.store.duplicateSong(appState.editorDraft);
      if (!copy) return;
      appState.editorDraft = {
        id: copy.id,
        title: copy.title,
        artist: copy.artist,
        key: copy.key,
        fontSize: copy.fontSize,
        chordColor: copy.chordColor,
        content: copy.content,
        acordesRecorrentes: Array.isArray(copy.acordesRecorrentes) ? [...copy.acordesRecorrentes] : [],
      };
      syncFromDraft();
      await updateDeleteButtonVisibility();
      await refreshSidebarBadges();
      elTitle.focus();
      elTitle.select();
      showToast(`Cópia criada e salva: "${copy.title}"`, 'success');
    });

    // Recolher / Expandir e Redimensionar painel lateral direito do editor (Desktop) com persistência no localStorage
    const elStudioBody = document.getElementById('editorStudioBody');
    const elEditorSidePanel = document.getElementById('editorSidePanel');
    const elEditorSideResizer = document.getElementById('editorSideResizer');
    const btnToggleEditorPanel = document.getElementById('btnToggleEditorPanel');
    let currentSideWidth = initialSideWidth;

    const applySidePanelWidth = (nextWidth, persist = false) => {
      const clamped = clampSidePanelWidth(nextWidth);
      currentSideWidth = clamped;
      elEditorSidePanel?.style.setProperty('--editor-side-width', `${clamped}px`);
      elEditorSideResizer?.setAttribute('aria-valuenow', String(clamped));
      if (persist) saveSidePanelWidth(clamped);
    };

    elEditorSideResizer?.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      elEditorSideResizer.classList.add('is-dragging');
      document.body.classList.add('is-resizing-panel');

      const onPointerMove = (moveEvent) => {
        const rightEdge = elStudioBody ? elStudioBody.getBoundingClientRect().right : global.innerWidth;
        applySidePanelWidth(rightEdge - moveEvent.clientX, false);
      };

      const onPointerEnd = () => {
        global.removeEventListener('pointermove', onPointerMove);
        global.removeEventListener('pointerup', onPointerEnd);
        global.removeEventListener('pointercancel', onPointerEnd);
        elEditorSideResizer.classList.remove('is-dragging');
        document.body.classList.remove('is-resizing-panel');
        saveSidePanelWidth(currentSideWidth);
      };

      global.addEventListener('pointermove', onPointerMove);
      global.addEventListener('pointerup', onPointerEnd);
      global.addEventListener('pointercancel', onPointerEnd);
    });

    elEditorSideResizer?.addEventListener('dblclick', (e) => {
      e.preventDefault();
      applySidePanelWidth(SIDE_PANEL_DEFAULT_WIDTH, true);
      showToast(`Largura do painel restaurada (${SIDE_PANEL_DEFAULT_WIDTH}px).`);
    });

    btnToggleEditorPanel?.addEventListener('click', async () => {
      const next = !appState.settings.editorSideCollapsed;
      appState.settings.editorSideCollapsed = next;
      elEditorSidePanel?.classList.toggle('is-collapsed', next);
      elEditorSideResizer?.classList.toggle('is-hidden', next);
      btnToggleEditorPanel.setAttribute('aria-expanded', String(!next));
      btnToggleEditorPanel.title = next
        ? 'Expandir painel direito de controles'
        : 'Recolher painel direito de controles';
      btnToggleEditorPanel.innerHTML = `
        ${icon(next ? 'panelLeftClose' : 'panelLeftOpen', 14)}
        <span class="hide-sm">${next ? 'Mostrar painel' : 'Ocultar painel'}</span>
      `;
      await global.store.saveSettings({ editorSideCollapsed: next });
    });

    // Recolher / Expandir painel de controles no Mobile
    const elEditorShell = document.getElementById('editorShell');
    const btnToggleMobileMeta = document.getElementById('btnToggleMobileMeta');
    btnToggleMobileMeta?.addEventListener('click', () => {
      appState.mobileMetaCollapsed = !appState.mobileMetaCollapsed;
      elEditorShell?.classList.toggle('mobile-meta-collapsed', appState.mobileMetaCollapsed);
      btnToggleMobileMeta.setAttribute('aria-expanded', String(!appState.mobileMetaCollapsed));
      btnToggleMobileMeta.innerHTML = `
        ${icon(appState.mobileMetaCollapsed ? 'chevronDown' : 'chevronUp', 14)}
        <span>${appState.mobileMetaCollapsed ? 'Mostrar controles' : 'Ocultar controles'}</span>
      `;
    });

    // Enviar cifra atual para celular via QR Code / link comprimido
    document.getElementById('btnSendToMobile')?.addEventListener('click', () => {
      const s = appState.editorDraft;
      const payloadSong = {
        id: s.id || null,
        title: s.title || '',
        artist: s.artist || '',
        key: s.key || 'C',
        fontSize: Number(s.fontSize) || 10.5,
        chordColor: s.chordColor || DEFAULT_COLOR,
        content: s.content || '',
        ...(Array.isArray(s.acordesRecorrentes) && s.acordesRecorrentes.length
          ? { acordesRecorrentes: [...s.acordesRecorrentes] }
          : {}),
      };
      global.AppModals.openShareQrModal({
        mode: 'song',
        payload: { v: 1, type: 'song', song: payloadSong },
        title: 'Enviar Cifra para Celular',
        subtitle: `${(s.title || '').trim() || 'Cifra atual'} • Escaneie o QR Code ou copie o link`,
      });
    });

    // Excluir cifra atualmente aberta no editor (com confirmação obrigatória)
    btnDeleteCurrent?.addEventListener('click', async () => {
      const id = appState.editorDraft?.id;
      if (!id) return;
      const saved = await global.store.getSong(id);
      const songName = saved?.title || appState.editorDraft.title || 'esta cifra';
      const ok = await confirmDialog({
        title: 'Excluir cifra',
        message: `Tem certeza que deseja excluir '${songName}'? Essa ação não pode ser desfeita.`,
        cancelLabel: 'Cancelar',
        confirmLabel: 'Sim, excluir',
        danger: true,
      });
      if (!ok) return;
      await global.store.deleteSong(id);
      resetEditorToBlank();
      await refreshSidebarBadges();
      elTitle.focus();
      showToast(`"${songName}" excluída do Catálogo.`);
    });

    // Modal Catálogo de Cifras
    document.getElementById('btnOpenCatalog').addEventListener('click', () => {
      global.AppModals.openCatalogModal(appState.editorDraft, {
        onLoadEditor(song) {
          appState.editorDraft = {
            id: song.id,
            title: song.title,
            artist: song.artist,
            key: song.preferredKey || song.key,
            fontSize: song.fontSize || 10.5,
            chordColor: song.chordColor || DEFAULT_COLOR,
            content: song.content,
            acordesRecorrentes: Array.isArray(song.acordesRecorrentes) ? [...song.acordesRecorrentes] : [],
          };
          resetTransientC2cState(appState.editorDraft.key);
          syncFromDraft();
          updateDeleteButtonVisibility();
          showToast('Cifra carregada no editor!');
        },
        onDuplicated(copy) {
          appState.editorDraft = {
            id: copy.id,
            title: copy.title,
            artist: copy.artist,
            key: copy.key,
            fontSize: copy.fontSize || 10.5,
            chordColor: copy.chordColor || DEFAULT_COLOR,
            content: copy.content,
            acordesRecorrentes: Array.isArray(copy.acordesRecorrentes) ? [...copy.acordesRecorrentes] : [],
          };
          resetTransientC2cState(appState.editorDraft.key);
          syncFromDraft();
          updateDeleteButtonVisibility();
        },
        onDeleted(deletedId) {
          if (appState.editorDraft?.id === deletedId) {
            resetEditorToBlank();
          }
        },
        onOpenStage(songId) {
          loadPage('song', { songId });
        },
        onSavedCurrent(saved) {
          appState.editorDraft.id = saved.id;
          global.store.saveEditorDraft(appState.editorDraft);
          updateDeleteButtonVisibility();
        },
        onChanged() {
          refreshSidebarBadges();
        },
      });
    });

    document.getElementById('btnClearEditor').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Limpar editor',
        message: 'Deseja limpar os campos para começar uma nova cifra em branco? A cifra anterior salva no Catálogo não será apagada.',
        cancelLabel: 'Cancelar',
        confirmLabel: 'Limpar',
        danger: true,
      });
      if (!ok) return;
      resetEditorToBlank();
      elTitle.focus();
      showToast('Editor limpo para nova cifra.');
    });

    document.querySelectorAll('.quick-tag-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const snippet = btn.getAttribute('data-insert');
        const start = elEditor.selectionStart;
        const end = elEditor.selectionEnd;
        elEditor.value = elEditor.value.substring(0, start) + snippet + elEditor.value.substring(end);
        elEditor.selectionStart = elEditor.selectionEnd = start + snippet.length;
        appState.editorDraft.content = elEditor.value;
        updatePreview();
        if (appState.c2c.mode === 'click') {
          renderClickSurface();
        } else {
          elEditor.focus();
        }
      });
    });

    // Seletor de visualização Desktop (Só Editor / Tela Dividida / Só Pré-visualização) com persistência no localStorage
    const elEditorWorkspace = document.getElementById('editorWorkspace');
    const elViewSwitch = document.getElementById('editorViewSwitch');

    const applyEditorViewMode = (mode) => {
      const valid = mode === 'editor' || mode === 'preview' ? mode : 'split';
      appState.settings.editorViewMode = valid;
      elEditorWorkspace?.classList.toggle('view-editor-only', valid === 'editor');
      elEditorWorkspace?.classList.toggle('view-preview-only', valid === 'preview');
      elViewSwitch?.querySelectorAll('[data-view-mode]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.viewMode === valid);
      });
    };

    elViewSwitch?.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextMode = btn.dataset.viewMode;
        applyEditorViewMode(nextMode);
        await global.store.saveSettings({ editorViewMode: nextMode });
      });
    });

    // Abas Mobile
    const tabEditor = document.getElementById('tabBtnEditor');
    const tabPreview = document.getElementById('tabBtnPreview');
    const editorPane = document.getElementById('editorPane');
    const previewPane = document.getElementById('previewPane');

    tabEditor.addEventListener('click', () => {
      appState.editorMobileTab = 'editor';
      editorPane.classList.remove('mobile-hidden');
      previewPane.classList.add('mobile-hidden');
      tabEditor.classList.add('active');
      tabPreview.classList.remove('active');
    });

    tabPreview.addEventListener('click', () => {
      appState.editorMobileTab = 'preview';
      previewPane.classList.remove('mobile-hidden');
      editorPane.classList.add('mobile-hidden');
      tabPreview.classList.add('active');
      tabEditor.classList.remove('active');
    });

    updatePreview();
    renderPaletteUI();
    updateSurfaceToolState();
    if (appState.c2c.mode === 'click') {
      renderClickSurface();
    }
  }

  // =========================================================================
  // TELA 2: INÍCIO / CATÁLOGO PRINCIPAL (renderHome)
  // =========================================================================
  function renderSongCard(song) {
    const origKey = song.originalKey || song.key || '—';
    const stageKey = song.preferredKey && song.preferredKey !== origKey ? song.preferredKey : null;
    const editedDate = formatShortDate(song.updatedAt);

    return `
      <article class="song-card">
        <div class="song-card-body-click" data-open-song="${escapeHtml(song.id)}" title="Abrir em Modo Tocar">
          <div class="song-card-top">
            <div style="min-width:0">
              <h3 class="song-card-title">${escapeHtml(song.title)}</h3>
              <p class="song-card-artist">${escapeHtml(song.artist || 'Sem artista')}</p>
            </div>
            <button type="button" class="fav-btn ${song.isFavorite ? 'is-fav' : ''}" data-toggle-fav="${escapeHtml(song.id)}" title="${song.isFavorite ? 'Remover dos favoritos' : 'Favoritar'}">
              ${icon('heart', 15, song.isFavorite ? 'currentColor' : 'none')}
            </button>
          </div>

          <div class="song-meta-row">
            <span class="tag-pill key-pill">Tom: ${escapeHtml(origKey)}</span>
            ${stageKey ? `<span class="tag-pill">Palco: ${escapeHtml(stageKey)}</span>` : ''}
            ${song.category ? `<span class="tag-pill">${escapeHtml(song.category)}</span>` : ''}
            ${editedDate ? `<span class="song-card-date" title="Última edição">${escapeHtml(editedDate)}</span>` : ''}
          </div>
        </div>

        <div class="song-card-actions">
          <button type="button" class="btn btn-primary btn-sm" data-open-song="${escapeHtml(song.id)}">
            ${icon('play', 13)} <span>Tocar</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-edit-song="${escapeHtml(song.id)}">
            ${icon('edit', 13)} <span>Editar</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-duplicate-card="${escapeHtml(song.id)}" title="Duplicar cifra">
            ${icon('copy', 13)} <span>Duplicar</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-add-setlist="${escapeHtml(song.id)}" title="Adicionar a Setlist" style="margin-left:auto">
            ${icon('listMusic', 13)}
          </button>
          <button type="button" class="btn btn-delete-subtle btn-sm" data-delete-card="${escapeHtml(song.id)}" title="Excluir cifra" aria-label="Excluir cifra">
            ${icon('trash', 13)}
          </button>
        </div>
      </article>
    `;
  }

  function bindSongCardActions(container, onReRender) {
    container.querySelectorAll('[data-open-song]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-toggle-fav]')) return;
        loadPage('song', { songId: el.dataset.openSong });
      });
    });

    container.querySelectorAll('[data-edit-song]').forEach((el) => {
      el.addEventListener('click', async () => {
        const song = await global.store.getSong(el.dataset.editSong);
        if (!song) return;
        appState.editorDraft = {
          id: song.id,
          title: song.title,
          artist: song.artist,
          key: song.preferredKey || song.key,
          fontSize: song.fontSize || 10.5,
          chordColor: song.chordColor || DEFAULT_COLOR,
          content: song.content,
          acordesRecorrentes: Array.isArray(song.acordesRecorrentes) ? [...song.acordesRecorrentes] : [],
        };
        await global.store.saveEditorDraft(appState.editorDraft);
        loadPage('editor');
      });
    });

    container.querySelectorAll('[data-duplicate-card]').forEach((el) => {
      el.addEventListener('click', async () => {
        const copy = await global.store.duplicateSong(el.dataset.duplicateCard);
        if (!copy) return;
        appState.editorDraft = {
          id: copy.id,
          title: copy.title,
          artist: copy.artist,
          key: copy.key,
          fontSize: copy.fontSize || 10.5,
          chordColor: copy.chordColor || DEFAULT_COLOR,
          content: copy.content,
          acordesRecorrentes: Array.isArray(copy.acordesRecorrentes) ? [...copy.acordesRecorrentes] : [],
        };
        await refreshSidebarBadges();
        showToast(`Cópia criada no Catálogo: "${copy.title}"`, 'success');
        if (onReRender) onReRender();
      });
    });

    container.querySelectorAll('[data-toggle-fav]').forEach((el) => {
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        const isFav = await global.store.toggleFavorite(el.dataset.toggleFav);
        showToast(isFav ? 'Adicionada aos favoritos!' : 'Removida dos favoritos.');
        await refreshSidebarBadges();
        if (onReRender) onReRender();
      });
    });

    container.querySelectorAll('[data-add-setlist]').forEach((el) => {
      el.addEventListener('click', async () => {
        const song = await global.store.getSong(el.dataset.addSetlist);
        if (song) global.AppModals.openAddToSetlistModal(song, () => refreshSidebarBadges());
      });
    });

    container.querySelectorAll('[data-delete-card]').forEach((el) => {
      el.addEventListener('click', async () => {
        const id = el.dataset.deleteCard;
        const song = await global.store.getSong(id);
        const songName = song?.title || 'esta cifra';
        const ok = await confirmDialog({
          title: 'Excluir cifra',
          message: `Tem certeza que deseja excluir '${songName}'? Essa ação não pode ser desfeita.`,
          cancelLabel: 'Cancelar',
          confirmLabel: 'Sim, excluir',
          danger: true,
        });
        if (!ok) return;
        await global.store.deleteSong(id);
        if (appState.editorDraft?.id === id) {
          appState.editorDraft = {
            id: null,
            title: '',
            artist: '',
            key: 'C',
            fontSize: appState.settings.fontSize || 10.5,
            chordColor: appState.settings.chordColor || DEFAULT_COLOR,
            content: '',
            acordesRecorrentes: [],
          };
          await global.store.saveEditorDraft(appState.editorDraft);
        }
        await refreshSidebarBadges();
        showToast(`"${songName}" excluída do Catálogo.`);
        if (onReRender) onReRender();
      });
    });
  }

  async function renderHome(main) {
    const allSongs = await global.store.listSongs();
    const artists = Array.from(new Set(allSongs.map((s) => s.artist).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'pt-BR')
    );
    const keys = Array.from(new Set(allSongs.map((s) => s.originalKey || s.key).filter(Boolean))).sort();
    const songs = await global.store.listSongs(appState.catalogFilters);

    main.innerHTML = `
      <div class="page-container">
        <div class="home-hero-header">
          <div class="home-brand-group">
            <div class="brand-logo" aria-hidden="true">
              ${icon('music', 20)}
            </div>
            <div>
              <h1 class="page-title" style="display:flex;align-items:center;gap:0.25rem">
                <span>Cifra</span><span class="brand-title"><span class="accent" style="font-size:1.4rem">JAM</span></span>
              </h1>
              <p class="page-subtitle" id="catalogSubtitle">${songs.length} ${songs.length === 1 ? 'cifra salva' : 'cifras salvas'} • Toque ao vivo, transponha tons e imprima em A4</p>
            </div>
          </div>

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
            <button type="button" class="btn btn-primary" id="btnHomeNewSong" style="min-height:42px;padding:0.55rem 1.05rem">
              ${icon('filePlus', 16)} <span>+ Nova Cifra</span>
            </button>
          </div>
        </div>

        <div class="filter-bar">
          <input type="search" id="catSearch" class="filter-input" placeholder="Buscar por título, artista ou tom (ex: Eb, G, Am)..." value="${escapeHtml(appState.catalogFilters.query)}" />
          <select id="catArtist" class="filter-select" aria-label="Filtrar por artista">
            <option value="all">Todos os artistas</option>
            ${artists.map((a) => `<option value="${escapeHtml(a)}" ${appState.catalogFilters.artist === a ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
          </select>
          <select id="catKey" class="filter-select" aria-label="Filtrar por tom">
            <option value="all">Todos os tons</option>
            ${keys.map((k) => `<option value="${escapeHtml(k)}" ${appState.catalogFilters.key === k ? 'selected' : ''}>Tom ${escapeHtml(k)}</option>`).join('')}
          </select>
          <select id="catSort" class="filter-select" aria-label="Ordenar por">
            <option value="recent" ${appState.catalogFilters.sort === 'recent' ? 'selected' : ''}>Mais recentes</option>
            <option value="title" ${appState.catalogFilters.sort === 'title' ? 'selected' : ''}>Título (A-Z)</option>
            <option value="artist" ${appState.catalogFilters.sort === 'artist' ? 'selected' : ''}>Artista (A-Z)</option>
          </select>
        </div>

        <div id="catalogResultsSlot"></div>
      </div>
    `;

    const paintResults = async () => {
      const [totalAll, filtered] = await Promise.all([
        global.store.listSongs(),
        global.store.listSongs(appState.catalogFilters),
      ]);
      const subtitleEl = document.getElementById('catalogSubtitle');
      const slotEl = document.getElementById('catalogResultsSlot');
      if (subtitleEl) {
        subtitleEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'cifra salva' : 'cifras salvas'} • Toque ao vivo, transponha tons e imprima em A4`;
      }
      if (!slotEl) return;

      if (totalAll.length === 0) {
        slotEl.innerHTML = `
          <div class="empty-state" style="padding:3.25rem 1.5rem">
            <div style="width:56px;height:56px;border-radius:16px;background:var(--brand-50);color:var(--brand-text);border:1px solid var(--brand-200);display:inline-flex;align-items:center;justify-content:center">
              ${icon('music', 28)}
            </div>
            <h3>Seu catálogo de cifras está vazio</h3>
            <p>Comece criando sua primeira cifra para tocar ao vivo, transpor de tom em tempo real e exportar em PDF A4.</p>
            <button type="button" class="btn btn-primary" id="btnCreateFirstSong" style="min-height:44px;padding:0.65rem 1.35rem;font-size:0.9rem">
              ${icon('plus', 17)} <span>Criar minha primeira cifra</span>
            </button>
          </div>`;
        document.getElementById('btnCreateFirstSong')?.addEventListener('click', startNewSongInEditor);
        return;
      }

      if (filtered.length) {
        slotEl.innerHTML = `<div class="songs-grid" id="catalogGrid">${filtered.map(renderSongCard).join('')}</div>`;
        bindSongCardActions(slotEl, paintResults);
      } else {
        slotEl.innerHTML = `
          <div class="empty-state">
            ${icon('music', 32)}
            <h3>Nenhuma cifra encontrada</h3>
            <p>Nenhum resultado corresponde aos filtros atuais. Tente outra busca ou limpe os filtros.</p>
            <button type="button" class="btn btn-secondary" id="btnClearCatalogFilters">Limpar filtros</button>
          </div>`;
        document.getElementById('btnClearCatalogFilters')?.addEventListener('click', () => {
          appState.catalogFilters = { query: '', artist: 'all', key: 'all', sort: 'recent' };
          renderHome(main);
        });
      }
    };

    document.getElementById('btnHomeNewSong').addEventListener('click', startNewSongInEditor);

    document.getElementById('catSearch').addEventListener('input', (e) => {
      appState.catalogFilters.query = e.target.value;
      paintResults();
    });
    document.getElementById('catArtist').addEventListener('change', (e) => {
      appState.catalogFilters.artist = e.target.value;
      paintResults();
    });
    document.getElementById('catKey').addEventListener('change', (e) => {
      appState.catalogFilters.key = e.target.value;
      paintResults();
    });
    document.getElementById('catSort').addEventListener('change', (e) => {
      appState.catalogFilters.sort = e.target.value;
      paintResults();
    });

    await paintResults();
  }

  // =========================================================================
  // TELA 3: MODO TOCAR / VISUALIZADOR DE PALCO (renderSong)
  // =========================================================================
  async function renderSong(main, songId) {
    let song = songId ? await global.store.getSong(songId) : null;
    if (!song) {
      const list = await global.store.listSongs();
      song = list[0] || null;
    }

    if (!song) {
      main.innerHTML = `
        <div class="page-container">
          <div class="empty-state">
            ${icon('mic', 32)}
            <h3>Nenhuma cifra disponível para tocar</h3>
            <p>Crie sua primeira cifra para abrir no Modo Tocar com transposição ao vivo.</p>
            <button type="button" class="btn btn-primary" id="btnStageGoEditor">Criar minha primeira cifra</button>
          </div>
        </div>`;
      document.getElementById('btnStageGoEditor').addEventListener('click', startNewSongInEditor);
      return;
    }

    appState.songId = song.id;

    const originalKey = (song.originalKey || song.key || 'C').trim();
    const keySuffix = originalKey.replace(/^[A-G](#|b)?/, '');
    const preferredKey = await global.store.getPreferredKey(song.id);

    let displayKey = song.key || 'C';
    let displayContent = song.content || '';
    if (preferredKey && preferredKey !== song.key) {
      const semi = semitonesBetween(song.key, preferredKey);
      const preferFlat = preferredKey.includes('b') || ['F', 'Bb', 'Eb', 'Ab', 'Db'].includes(preferredKey.replace(/m$/, ''));
      const tr = transposeContent(displayContent, displayKey, semi, preferFlat);
      displayKey = tr.key;
      displayContent = tr.content;
    }

    appState.stage.song = song;
    appState.stage.displayKey = displayKey;
    appState.stage.displayContent = displayContent;
    appState.stage.fontSize = song.fontSize || 11.5;
    appState.stage.chordColor = song.chordColor || DEFAULT_COLOR;

    let setlistBannerHtml = '';
    let activeSetlist = null;
    if (appState.setlistContext?.setlistId) {
      activeSetlist = await global.store.getSetlist(appState.setlistContext.setlistId);
      if (activeSetlist && activeSetlist.songIds.length) {
        const idx = activeSetlist.songIds.indexOf(song.id);
        const total = activeSetlist.songIds.length;
        const hasPrev = idx > 0;
        const hasNext = idx >= 0 && idx < total - 1;
        setlistBannerHtml = `
          <div class="setlist-nav-banner">
            <div>
              <strong>Setlist: ${escapeHtml(activeSetlist.name)}</strong>
              <span style="color:var(--text-muted);margin-left:0.4rem">Faixa ${idx + 1} de ${total}</span>
            </div>
            <div style="display:flex;gap:0.4rem">
              <button type="button" class="btn btn-secondary btn-sm" id="btnSetlistPrev" ${!hasPrev ? 'disabled' : ''}>
                ${icon('chevronLeft', 14)} <span>Anterior</span>
              </button>
              <button type="button" class="btn btn-primary btn-sm" id="btnSetlistNext" ${!hasNext ? 'disabled' : ''}>
                <span>Próxima</span> ${icon('chevronRight', 14)}
              </button>
            </div>
          </div>`;
      }
    }

    main.innerHTML = `
      <div class="stage-wrapper">
        <!-- Navegação Superior do Modo Tocar -->
        <div class="stage-top-nav">
          <div class="stage-top-nav-group">
            <button type="button" id="btnStageBackHome" class="btn btn-secondary">
              ${icon('chevronLeft', 15)} <span>Voltar para Home</span>
            </button>
            <button type="button" id="btnStageEdit" class="btn btn-secondary">
              ${icon('edit', 15)} <span>Editar Cifra</span>
            </button>
          </div>

          <div class="stage-top-nav-group">
            <button type="button" id="btnStagePrintPdf" class="btn btn-primary" title="Imprimir ou salvar em PDF com o tom selecionado agora">
              ${icon('printer', 15)} <span>Imprimir / Salvar PDF</span>
            </button>
            <button type="button" id="btnStagePdf" class="icon-btn" title="Baixar arquivo PDF diretamente (offline)" aria-label="Baixar PDF">
              ${icon('fileDown', 15)}
            </button>
            <button type="button" id="btnStageDelete" class="icon-btn btn-delete-subtle" title="Excluir cifra" aria-label="Excluir cifra">
              ${icon('trash', 15)}
            </button>
          </div>
        </div>

        ${setlistBannerHtml}

        <!-- Barra de Controles ao Vivo (Tom −/+, 12 tons, Fonte A-/A+, Auto-scroll) -->
        <div class="stage-toolbar">
          <div class="stage-toolbar-row">
            <div class="stage-control-group">
              <div class="stage-transpose-box">
                <button type="button" id="btnStageDown" class="stage-transpose-btn" title="Descer meio tom (−½)" aria-label="Descer meio tom">−</button>
                <div class="stage-key-pill">
                  <small>Tom atual</small>
                  <strong id="stageKeyDisplay">${escapeHtml(displayKey)}</strong>
                </div>
                <button type="button" id="btnStageUp" class="stage-transpose-btn" title="Subir meio tom (+½)" aria-label="Subir meio tom">+</button>
              </div>

              <button type="button" id="btnStageOrigKey" class="btn btn-soft btn-sm" title="Restaurar tom original (${escapeHtml(originalKey)})">
                ${icon('rotateCcw', 13)} <span>Restaurar tom original (${escapeHtml(originalKey)})</span>
              </button>
            </div>

            <div class="stage-control-group">
              <div class="font-scale-group" title="Tamanho da fonte da cifra">
                <button type="button" id="btnStageFontDown" class="font-scale-btn" aria-label="Diminuir fonte da cifra">A-</button>
                <span id="stageFontSizeLabel" class="font-scale-val">${escapeHtml(appState.stage.fontSize)}pt</span>
                <button type="button" id="btnStageFontUp" class="font-scale-btn" aria-label="Aumentar fonte da cifra">A+</button>
              </div>

              <div class="autoscroll-bar">
                <button type="button" id="btnStageAutoScroll" class="btn btn-secondary btn-sm">
                  ${icon('play', 14)} <span>Rolar</span>
                </button>
                <input type="range" id="stageScrollSpeed" min="0.4" max="3.5" step="0.2" value="${appState.stage.scrollSpeed}" title="Velocidade da rolagem automática" />
              </div>

              <button type="button" id="btnStageChords" class="btn btn-secondary btn-sm" title="Dicionário de acordes desta música">
                ${icon('bookOpen', 14)} <span class="hide-sm">Acordes</span>
              </button>
              <button type="button" id="btnStageFav" class="fav-btn ${song.isFavorite ? 'is-fav' : ''}" title="Favoritar">
                ${icon('heart', 15, song.isFavorite ? 'currentColor' : 'none')}
              </button>
              <button type="button" id="btnStageSetlist" class="icon-btn" title="Adicionar a Setlist">
                ${icon('listMusic', 15)}
              </button>
              <button type="button" id="btnStageOptions" class="icon-btn" title="Opções da cifra">
                ${icon('sliders', 15)}
              </button>
            </div>
          </div>

          <!-- Seletor direto dos 12 tons -->
          <div class="tone-picker-bar" id="stageTonePickerBar" role="group" aria-label="Escolher tom diretamente">
            <span class="tone-picker-label">Tom direto:</span>
            ${TONE_OPTIONS.map((root) => {
              const label = root + keySuffix;
              return `<button type="button" class="tone-chip" data-pick-tone="${escapeHtml(root)}">${escapeHtml(label)}</button>`;
            }).join('')}
          </div>
        </div>

        <article class="stage-sheet">
          <header class="a4-header">
            <div style="min-width:0;flex:1">
              <h1 class="a4-title">${escapeHtml(song.title)}</h1>
              <p class="a4-artist">
                ${escapeHtml(song.artist || '')}
                ${song.bpm ? ` • ${escapeHtml(song.bpm)} BPM` : ''}
                ${song.category ? ` • ${escapeHtml(song.category)}` : ''}
              </p>
            </div>
            <div class="a4-key-badge">
              <span>Tom:</span>
              <strong id="stageHeaderKey" style="color:${escapeHtml(appState.stage.chordColor)}">${escapeHtml(displayKey)}</strong>
            </div>
          </header>

          <div id="stageSheetBody" class="chord-sheet-content" style="font-size:${appState.stage.fontSize}pt"></div>
        </article>
      </div>
    `;

    const topbarCtx = document.getElementById('topbarContextControls');
    if (topbarCtx) {
      topbarCtx.innerHTML = `
        <button type="button" id="topbarBtnToneDown" class="icon-btn hide-sm" title="Descer meio tom">−½</button>
        <button type="button" id="topbarBtnToneUp" class="icon-btn hide-sm" title="Subir meio tom">+½</button>
        <button type="button" id="topbarBtnAutoScroll" class="icon-btn" title="Rolagem automática">
          ${icon('play', 14)}
        </button>
      `;
    }

    const bodyEl = document.getElementById('stageSheetBody');
    const keyDisplayEl = document.getElementById('stageKeyDisplay');
    const headerKeyEl = document.getElementById('stageHeaderKey');
    const fontSizeLabelEl = document.getElementById('stageFontSizeLabel');
    const tonePickerBar = document.getElementById('stageTonePickerBar');

    const updateActiveToneChip = () => {
      const currentRoot = (String(appState.stage.displayKey || '').match(/^[A-G](#|b)?/) || ['C'])[0];
      const currentIdx = noteIndex(currentRoot);
      tonePickerBar?.querySelectorAll('[data-pick-tone]').forEach((chip) => {
        chip.classList.toggle('active', noteIndex(chip.dataset.pickTone) === currentIdx);
      });
    };

    const paintStageSheet = () => {
      keyDisplayEl.textContent = appState.stage.displayKey;
      headerKeyEl.textContent = appState.stage.displayKey;
      headerKeyEl.style.color = appState.stage.chordColor;
      if (fontSizeLabelEl) fontSizeLabelEl.textContent = `${appState.stage.fontSize}pt`;
      bodyEl.style.fontSize = `${appState.stage.fontSize}pt`;
      bodyEl.innerHTML = renderChordSheetHtml(appState.stage.displayContent, appState.stage.chordColor, true);
      updateActiveToneChip();

      bodyEl.querySelectorAll('[data-chord-click]').forEach((el) => {
        el.addEventListener('click', () => {
          const chords = extractChords(appState.stage.displayContent);
          global.AppModals.openChordDictionaryModal(chords, el.dataset.chordClick);
        });
      });
    };

    const transposeStage = async (semi) => {
      const tr = transposeContent(appState.stage.displayContent, appState.stage.displayKey, semi);
      appState.stage.displayKey = tr.key;
      appState.stage.displayContent = tr.content;
      await global.store.setPreferredKey(song.id, tr.key === song.key ? null : tr.key);
      paintStageSheet();
      showToast(`Tom alterado para ${tr.key}`);
    };

    const jumpToToneRoot = async (targetRoot) => {
      const semi = semitonesBetween(song.key, targetRoot);
      const preferFlat = targetRoot.includes('b') || targetRoot === 'F';
      const tr = transposeContent(song.content, song.key, semi, preferFlat);
      appState.stage.displayKey = targetRoot + keySuffix;
      appState.stage.displayContent = tr.content;
      await global.store.setPreferredKey(
        song.id,
        appState.stage.displayKey === song.key ? null : appState.stage.displayKey
      );
      paintStageSheet();
      showToast(`Tom alterado para ${appState.stage.displayKey}`);
    };

    document.getElementById('btnStageBackHome').addEventListener('click', () => loadPage('home'));
    document.getElementById('btnStageDown').addEventListener('click', () => transposeStage(-1));
    document.getElementById('btnStageUp').addEventListener('click', () => transposeStage(1));
    document.getElementById('topbarBtnToneDown')?.addEventListener('click', () => transposeStage(-1));
    document.getElementById('topbarBtnToneUp')?.addEventListener('click', () => transposeStage(1));

    tonePickerBar?.querySelectorAll('[data-pick-tone]').forEach((chip) => {
      chip.addEventListener('click', () => jumpToToneRoot(chip.dataset.pickTone));
    });

    document.getElementById('btnStageOrigKey').addEventListener('click', async () => {
      appState.stage.displayKey = song.key;
      appState.stage.displayContent = song.content;
      await global.store.setPreferredKey(song.id, null);
      paintStageSheet();
      showToast(`Tom original restaurado (${song.key}).`);
    });

    document.getElementById('btnStagePrintPdf').addEventListener('click', () => {
      printWithAutoTitle(song.title, appState.stage.displayKey);
    });

    document.getElementById('btnStageAutoScroll').addEventListener('click', toggleAutoScroll);
    document.getElementById('topbarBtnAutoScroll')?.addEventListener('click', toggleAutoScroll);
    document.getElementById('stageScrollSpeed').addEventListener('input', (e) => {
      appState.stage.scrollSpeed = parseFloat(e.target.value) || 1.2;
    });

    document.getElementById('btnStageFontDown').addEventListener('click', () => {
      appState.stage.fontSize = Math.max(8, appState.stage.fontSize - 0.5);
      paintStageSheet();
    });
    document.getElementById('btnStageFontUp').addEventListener('click', () => {
      appState.stage.fontSize = Math.min(22, appState.stage.fontSize + 0.5);
      paintStageSheet();
    });

    document.getElementById('btnStageChords').addEventListener('click', () => {
      const chords = extractChords(appState.stage.displayContent);
      global.AppModals.openChordDictionaryModal(chords);
    });

    document.getElementById('btnStageFav').addEventListener('click', async (e) => {
      const isFav = await global.store.toggleFavorite(song.id);
      song.isFavorite = isFav;
      const btn = e.currentTarget;
      btn.classList.toggle('is-fav', isFav);
      btn.innerHTML = icon('heart', 15, isFav ? 'currentColor' : 'none');
      await refreshSidebarBadges();
      showToast(isFav ? 'Adicionada aos favoritos!' : 'Removida dos favoritos.');
    });

    document.getElementById('btnStageSetlist').addEventListener('click', () => {
      global.AppModals.openAddToSetlistModal(song, () => refreshSidebarBadges());
    });

    document.getElementById('btnStageOptions').addEventListener('click', () => {
      global.AppModals.openSongOptionsModal(
        { ...song, fontSize: appState.stage.fontSize, chordColor: appState.stage.chordColor },
        async (opts) => {
          appState.stage.fontSize = opts.fontSize;
          appState.stage.chordColor = opts.chordColor;
          await global.store.saveSong({ ...song, ...opts });
          paintStageSheet();
          showToast('Opções da cifra atualizadas!', 'success');
        }
      );
    });

    document.getElementById('btnStageEdit').addEventListener('click', async () => {
      appState.editorDraft = {
        id: song.id,
        title: song.title,
        artist: song.artist,
        key: appState.stage.displayKey,
        fontSize: appState.stage.fontSize,
        chordColor: appState.stage.chordColor,
        content: appState.stage.displayContent,
        acordesRecorrentes: Array.isArray(song.acordesRecorrentes) ? [...song.acordesRecorrentes] : [],
      };
      await global.store.saveEditorDraft(appState.editorDraft);
      loadPage('editor');
    });

    document.getElementById('btnStagePdf').addEventListener('click', () => {
      generateSongPdf({
        title: song.title,
        artist: song.artist,
        key: appState.stage.displayKey,
        fontSize: appState.stage.fontSize,
        chordColor: appState.stage.chordColor,
        content: appState.stage.displayContent,
      });
    });

    document.getElementById('btnStageDelete').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Excluir cifra',
        message: `Tem certeza que deseja excluir '${song.title}'? Essa ação não pode ser desfeita.`,
        cancelLabel: 'Cancelar',
        confirmLabel: 'Sim, excluir',
        danger: true,
      });
      if (!ok) return;
      await global.store.deleteSong(song.id);
      if (appState.editorDraft?.id === song.id) {
        appState.editorDraft = {
          id: null,
          title: '',
          artist: '',
          key: 'C',
          fontSize: appState.settings.fontSize || 10.5,
          chordColor: appState.settings.chordColor || DEFAULT_COLOR,
          content: '',
          acordesRecorrentes: [],
        };
        await global.store.saveEditorDraft(appState.editorDraft);
      }
      appState.songId = null;
      showToast(`"${song.title}" excluída do Catálogo.`);
      await loadPage('home');
    });

    if (activeSetlist) {
      const idx = activeSetlist.songIds.indexOf(song.id);
      document.getElementById('btnSetlistPrev')?.addEventListener('click', () => {
        if (idx > 0) {
          loadPage('song', {
            songId: activeSetlist.songIds[idx - 1],
            setlistContext: { setlistId: activeSetlist.id },
          });
        }
      });
      document.getElementById('btnSetlistNext')?.addEventListener('click', () => {
        if (idx < activeSetlist.songIds.length - 1) {
          loadPage('song', {
            songId: activeSetlist.songIds[idx + 1],
            setlistContext: { setlistId: activeSetlist.id },
          });
        }
      });
    }

    paintStageSheet();
  }

  // =========================================================================
  // TELA 4: ARTISTAS (renderArtists)
  // =========================================================================
  async function renderArtists(main) {
    const artists = await global.store.listArtists();

    main.innerHTML = `
      <div class="page-container">
        <div class="page-header">
          <div>
            <h1 class="page-title">Artistas</h1>
            <p class="page-subtitle">${artists.length} ${artists.length === 1 ? 'artista cadastrado' : 'artistas cadastrados'} no seu repertório</p>
          </div>
        </div>

        ${
          artists.length
            ? `<div class="artists-grid">
                ${artists
                  .map((a) => {
                    const initials = a.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase();
                    return `
                  <button type="button" class="artist-card" data-artist-name="${escapeHtml(a.name)}">
                    <div class="artist-avatar">${escapeHtml(initials || '♪')}</div>
                    <div style="min-width:0">
                      <div style="font-size:0.92rem;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(a.name)}</div>
                      <div style="font-size:0.76rem;color:var(--text-muted)">${a.count} ${a.count === 1 ? 'cifra' : 'cifras'}</div>
                    </div>
                  </button>`;
                  })
                  .join('')}
              </div>`
            : `<div class="empty-state">
                ${icon('users', 32)}
                <h3>Nenhum artista encontrado</h3>
                <p>Adicione cifras no Estúdio para vê-las organizadas por artista.</p>
              </div>`
        }
      </div>
    `;

    main.querySelectorAll('[data-artist-name]').forEach((card) => {
      card.addEventListener('click', () => {
        appState.catalogFilters.query = '';
        appState.catalogFilters.key = 'all';
        loadPage('home', { artistFilter: card.dataset.artistName });
      });
    });
  }

  // =========================================================================
  // TELA 5: FAVORITOS (renderFavorites)
  // =========================================================================
  async function renderFavorites(main) {
    const favorites = await global.store.listFavorites();

    main.innerHTML = `
      <div class="page-container">
        <div class="page-header">
          <div>
            <h1 class="page-title">Favoritos</h1>
            <p class="page-subtitle">Acesso rápido às suas cifras mais tocadas</p>
          </div>
        </div>

        ${
          favorites.length
            ? `<div class="songs-grid" id="favoritesGrid">${favorites.map(renderSongCard).join('')}</div>`
            : `<div class="empty-state">
                ${icon('heart', 32)}
                <h3>Nenhuma cifra favorita ainda</h3>
                <p>Clique no ícone de coração em qualquer cifra do catálogo ou do Modo Palco para fixá-la aqui.</p>
                <button type="button" class="btn btn-primary" id="btnFavGoCatalog">Explorar Catálogo</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('btnFavGoCatalog')?.addEventListener('click', () => loadPage('home'));
    const grid = document.getElementById('favoritesGrid');
    if (grid) bindSongCardActions(grid, () => renderFavorites(main));
  }

  // =========================================================================
  // TELA 6: SETLISTS (renderSetlists)
  // =========================================================================
  async function renderSetlists(main) {
    const [setlists, allSongs] = await Promise.all([
      global.store.listSetlists(),
      global.store.listSongs(),
    ]);
    const songMap = new Map(allSongs.map((s) => [s.id, s]));

    main.innerHTML = `
      <div class="page-container">
        <div class="page-header">
          <div>
            <h1 class="page-title">Setlists</h1>
            <p class="page-subtitle">Monte sequências de músicas para tocar direto no Modo Palco</p>
          </div>
          <button type="button" class="btn btn-primary" id="btnCreateSetlist">
            ${icon('plus', 15)} <span>Novo Setlist</span>
          </button>
        </div>

        ${
          setlists.length
            ? `<div class="setlists-grid">
                ${setlists
                  .map((sl) => {
                    const resolved = (sl.songIds || []).map((id) => songMap.get(id)).filter(Boolean);
                    return `
                  <article class="setlist-card">
                    <div class="setlist-card-header">
                      <div style="min-width:0">
                        <h3 style="margin:0;font-size:0.96rem;font-weight:700;color:var(--text-primary)">${escapeHtml(sl.name)}</h3>
                        <p style="margin:0.2rem 0 0;font-size:0.75rem;color:var(--text-muted)">${escapeHtml(sl.description || `${resolved.length} músicas`)}</p>
                      </div>
                      <div style="display:flex;gap:0.25rem">
                        <button type="button" class="icon-btn" style="height:30px;min-width:30px" data-edit-sl="${escapeHtml(sl.id)}" title="Editar setlist">${icon('edit', 14)}</button>
                        <button type="button" class="icon-btn btn-delete-subtle" style="height:30px;min-width:30px" data-delete-sl="${escapeHtml(sl.id)}" title="Excluir setlist" aria-label="Excluir setlist">${icon('trash', 14)}</button>
                      </div>
                    </div>

                    <div class="setlist-songs-list">
                      ${
                        resolved.length
                          ? resolved
                              .map(
                                (s, idx) => `
                            <div class="setlist-song-row">
                              <button type="button" data-play-sl-song="${escapeHtml(s.id)}" data-sl-id="${escapeHtml(sl.id)}" style="flex:1;min-width:0;text-align:left;border:0;background:transparent;padding:0;display:flex;align-items:center;gap:0.45rem">
                                <span style="font-size:0.7rem;font-weight:700;color:var(--text-subtle);width:16px">${idx + 1}.</span>
                                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:var(--text-primary)">${escapeHtml(s.title)}</span>
                              </button>
                              <div style="display:flex;align-items:center;gap:0.2rem;flex-shrink:0">
                                <span class="tag-pill key-pill" style="font-size:0.66rem;padding:0.1rem 0.42rem">${escapeHtml(s.preferredKey || s.key)}</span>
                                <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 4px" data-move-up="${idx}" data-sl-id="${escapeHtml(sl.id)}" ${idx === 0 ? 'disabled' : ''} title="Mover para cima">${icon('chevronUp', 13)}</button>
                                <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 4px" data-move-down="${idx}" data-sl-id="${escapeHtml(sl.id)}" ${idx === resolved.length - 1 ? 'disabled' : ''} title="Mover para baixo">${icon('chevronDown', 13)}</button>
                                <button type="button" class="btn btn-delete-subtle btn-sm" style="padding:3px 5px;border-color:transparent" data-remove-sl-song="${escapeHtml(s.id)}" data-sl-id="${escapeHtml(sl.id)}" title="Remover cifra deste setlist" aria-label="Remover cifra deste setlist">${icon('trash', 13)}</button>
                              </div>
                            </div>`
                              )
                              .join('')
                          : `<p style="font-size:0.78rem;color:var(--text-subtle);text-align:center;padding:1rem 0;margin:0">Setlist vazio. Clique em editar para adicionar músicas.</p>`
                      }
                    </div>

                    <div class="setlist-card-footer">
                      <span style="font-size:0.72rem;color:var(--text-muted)">${resolved.length} ${resolved.length === 1 ? 'música' : 'músicas'}</span>
                      <button type="button" class="btn btn-primary btn-sm" data-start-sl="${escapeHtml(sl.id)}" ${!resolved.length ? 'disabled' : ''}>
                        ${icon('play', 13)} <span>Iniciar no Palco</span>
                      </button>
                    </div>
                  </article>`;
                  })
                  .join('')}
              </div>`
            : `<div class="empty-state">
                ${icon('listMusic', 32)}
                <h3>Nenhum setlist criado</h3>
                <p>Crie um setlist para organizar a ordem das cifras do seu culto, ensaio ou apresentação.</p>
                <button type="button" class="btn btn-primary" id="btnEmptyCreateSl">Criar primeiro Setlist</button>
              </div>`
        }
      </div>
    `;

    const openNew = () =>
      global.AppModals.openSetlistFormModal(null, async () => {
        await refreshSidebarBadges();
        renderSetlists(main);
      });

    document.getElementById('btnCreateSetlist')?.addEventListener('click', openNew);
    document.getElementById('btnEmptyCreateSl')?.addEventListener('click', openNew);

    main.querySelectorAll('[data-edit-sl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sl = await global.store.getSetlist(btn.dataset.editSl);
        if (sl) {
          global.AppModals.openSetlistFormModal(sl, () => renderSetlists(main));
        }
      });
    });

    main.querySelectorAll('[data-delete-sl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sl = await global.store.getSetlist(btn.dataset.deleteSl);
        const slName = sl?.name || 'este setlist';
        const ok = await confirmDialog({
          title: 'Excluir setlist',
          message: `Tem certeza que deseja excluir '${slName}'? Essa ação não pode ser desfeita.`,
          cancelLabel: 'Cancelar',
          confirmLabel: 'Sim, excluir',
          danger: true,
        });
        if (!ok) return;
        await global.store.deleteSetlist(btn.dataset.deleteSl);
        showToast(`Setlist "${slName}" excluído.`);
        await refreshSidebarBadges();
        renderSetlists(main);
      });
    });

    main.querySelectorAll('[data-remove-sl-song]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slId = btn.dataset.slId;
        const songId = btn.dataset.removeSlSong;
        const [sl, song] = await Promise.all([
          global.store.getSetlist(slId),
          global.store.getSong(songId),
        ]);
        const songName = song?.title || 'esta cifra';
        const slName = sl?.name || 'este setlist';
        const ok = await confirmDialog({
          title: 'Remover cifra do setlist',
          message: `Tem certeza que deseja excluir '${songName}' do setlist '${slName}'? Essa ação não pode ser desfeita.`,
          cancelLabel: 'Cancelar',
          confirmLabel: 'Sim, excluir',
          danger: true,
        });
        if (!ok) return;
        await global.store.removeSongFromSetlist(slId, songId);
        showToast(`"${songName}" removida de "${slName}".`);
        renderSetlists(main);
      });
    });

    main.querySelectorAll('[data-start-sl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sl = await global.store.getSetlist(btn.dataset.startSl);
        if (sl && sl.songIds.length) {
          loadPage('song', { songId: sl.songIds[0], setlistContext: { setlistId: sl.id } });
        }
      });
    });

    main.querySelectorAll('[data-play-sl-song]').forEach((btn) => {
      btn.addEventListener('click', () => {
        loadPage('song', {
          songId: btn.dataset.playSlSong,
          setlistContext: { setlistId: btn.dataset.slId },
        });
      });
    });

    const moveItem = async (slId, fromIdx, delta) => {
      const sl = await global.store.getSetlist(slId);
      if (!sl) return;
      const arr = [...sl.songIds];
      const toIdx = fromIdx + delta;
      if (toIdx < 0 || toIdx >= arr.length) return;
      [arr[fromIdx], arr[toIdx]] = [arr[toIdx], arr[fromIdx]];
      await global.store.reorderSetlistSongs(slId, arr);
      renderSetlists(main);
    };

    main.querySelectorAll('[data-move-up]').forEach((btn) => {
      btn.addEventListener('click', () => moveItem(btn.dataset.slId, Number(btn.dataset.moveUp), -1));
    });
    main.querySelectorAll('[data-move-down]').forEach((btn) => {
      btn.addEventListener('click', () => moveItem(btn.dataset.slId, Number(btn.dataset.moveDown), 1));
    });
  }

  // =========================================================================
  // AÇÕES GLOBAIS & INICIALIZAÇÃO
  // =========================================================================
  async function startNewSongInEditor() {
    appState.editorDraft = {
      id: null,
      title: '',
      artist: '',
      key: 'C',
      fontSize: appState.settings.fontSize || 10.5,
      chordColor: appState.settings.chordColor || DEFAULT_COLOR,
      content: '',
      acordesRecorrentes: [],
    };
    await global.store.saveEditorDraft(appState.editorDraft);
    await loadPage('editor');
    document.getElementById('inputTitle')?.focus();
  }

  function setupGlobalSearch() {
    const input = document.getElementById('globalSearchInput');
    const dropdown = document.getElementById('globalSearchDropdown');
    if (!input || !dropdown) return;

    input.addEventListener('input', async () => {
      const q = input.value.trim();
      if (!q) {
        dropdown.classList.add('hidden');
        dropdown.innerHTML = '';
        return;
      }
      const matches = await global.store.listSongs({ query: q });
      if (!matches.length) {
        dropdown.innerHTML = `<div style="padding:0.65rem;font-size:0.78rem;color:var(--text-muted);text-align:center">Nenhuma cifra encontrada para "${escapeHtml(q)}"</div>`;
      } else {
        dropdown.innerHTML = matches
          .slice(0, 6)
          .map(
            (s) => `
          <button type="button" class="search-dropdown-item" data-jump-song="${escapeHtml(s.id)}">
            <span style="min-width:0">
              <span style="display:block;font-size:0.82rem;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(s.title)}</span>
              <span style="display:block;font-size:0.72rem;color:var(--text-muted)">${escapeHtml(s.artist || 'Sem artista')}</span>
            </span>
            <span class="tag-pill key-pill">${escapeHtml(s.preferredKey || s.key)}</span>
          </button>`
          )
          .join('');

        dropdown.querySelectorAll('[data-jump-song]').forEach((btn) => {
          btn.addEventListener('click', () => {
            dropdown.classList.add('hidden');
            input.value = '';
            loadPage('song', { songId: btn.dataset.jumpSong });
          });
        });
      }
      dropdown.classList.remove('hidden');
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        appState.catalogFilters.query = input.value.trim();
        appState.catalogFilters.artist = 'all';
        dropdown.classList.add('hidden');
        loadPage('home');
      } else if (e.key === 'Escape') {
        dropdown.classList.add('hidden');
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.topbar-search-wrap')) {
        dropdown.classList.add('hidden');
      }
    });
  }

  function registerServiceWorker() {
    if (
      'serviceWorker' in navigator &&
      (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  /**
   * Lê e importa automaticamente cifras ou catálogo completo recebidos via hash #sync=...
   */
  async function handleIncomingSyncHash() {
    const hash = global.location.hash || '';
    if (!hash.startsWith('#sync=')) return false;

    const encoded = hash.slice('#sync='.length).trim();
    if (!encoded) return false;

    if (typeof global.LZString === 'undefined' || typeof global.LZString.decompressFromEncodedURIComponent !== 'function') {
      showToast('Não foi possível descomprimir o link de sincronização (lz-string indisponível).', 'error', 4000);
      return false;
    }

    try {
      const rawJson = global.LZString.decompressFromEncodedURIComponent(encoded);
      if (!rawJson) throw new Error('Link de sincronização corrompido ou incompleto.');
      const parsed = JSON.parse(rawJson);

      if (parsed && parsed.type === 'song' && parsed.song) {
        const imported = await global.store.importSyncedSong(parsed.song);
        appState.editorDraft = {
          id: imported.id,
          title: imported.title,
          artist: imported.artist,
          key: imported.key,
          fontSize: imported.fontSize || 10.5,
          chordColor: imported.chordColor || DEFAULT_COLOR,
          content: imported.content,
          acordesRecorrentes: Array.isArray(imported.acordesRecorrentes) ? [...imported.acordesRecorrentes] : [],
        };
        if (global.history && typeof global.history.replaceState === 'function') {
          global.history.replaceState(null, '', global.location.pathname + global.location.search);
        }
        await loadPage('editor');
        showToast('Cifra importada e salva no aparelho!', 'success', 3800);
        return true;
      }

      if (parsed && parsed.type === 'catalog' && Array.isArray(parsed.songs)) {
        const result = await global.store.importSyncedCatalog(parsed.songs);
        if (global.history && typeof global.history.replaceState === 'function') {
          global.history.replaceState(null, '', global.location.pathname + global.location.search);
        }
        await refreshSidebarBadges();
        await loadPage('home');
        const label = result.count === 1 ? '1 cifra sincronizada' : `${result.count} cifras sincronizadas`;
        showToast(`${label} no Catálogo!`, 'success', 4000);
        return true;
      }

      throw new Error('Formato de sincronização não reconhecido.');
    } catch (err) {
      showToast(err.message || 'Falha ao importar link de sincronização.', 'error', 4000);
      if (global.history && typeof global.history.replaceState === 'function') {
        global.history.replaceState(null, '', global.location.pathname + global.location.search);
      }
      return false;
    }
  }

  async function bootstrap() {
    await global.store.init();
    appState.settings = await global.store.getSettings();
    applyTheme(appState.settings.theme);
    applyFontScale(appState.settings.fontScale);
    applySidebarCollapsed(Boolean(appState.settings.sidebarCollapsed));

    document.getElementById('btnToggleSidebar')?.addEventListener('click', async () => {
      const next = !appState.settings.sidebarCollapsed;
      applySidebarCollapsed(next);
      await global.store.saveSettings({ sidebarCollapsed: next });
    });

    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.dataset.nav;
        if (target === 'home') {
          appState.catalogFilters.artist = 'all';
        }
        loadPage(target);
      });
    });

    document.getElementById('btnSidebarNewSong')?.addEventListener('click', startNewSongInEditor);

    document.getElementById('navChordDict')?.addEventListener('click', () => {
      closeMobileDrawer();
      const sourceText =
        appState.page === 'song'
          ? appState.stage.displayContent
          : appState.editorDraft?.content || '';
      global.AppModals.openChordDictionaryModal(extractChords(sourceText));
    });

    document.getElementById('btnOpenDrawer')?.addEventListener('click', openMobileDrawer);
    document.getElementById('btnCloseDrawer')?.addEventListener('click', closeMobileDrawer);
    document.getElementById('drawerBackdrop')?.addEventListener('click', closeMobileDrawer);

    document.getElementById('btnToggleTheme')?.addEventListener('click', async () => {
      const next = appState.settings.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      await global.store.saveSettings({ theme: next });
      showToast(next === 'dark' ? 'Modo escuro ativado' : 'Modo claro ativado');
    });

    document.getElementById('btnFontDown')?.addEventListener('click', async () => {
      applyFontScale(appState.settings.fontScale - 0.05);
      await global.store.saveSettings({ fontScale: appState.settings.fontScale });
    });
    document.getElementById('btnFontUp')?.addEventListener('click', async () => {
      applyFontScale(appState.settings.fontScale + 0.05);
      await global.store.saveSettings({ fontScale: appState.settings.fontScale });
    });

    setupGlobalSearch();
    registerServiceWorker();

    global.addEventListener('hashchange', () => {
      if ((global.location.hash || '').startsWith('#sync=')) {
        handleIncomingSyncHash();
      }
    });

    const synced = await handleIncomingSyncHash();
    if (!synced) {
      await loadPage('home');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);

  global.CifraApp = { loadPage, renderPage };
})(window);
