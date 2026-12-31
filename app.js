(() => {
  "use strict";

  const DB_NAME = "minha-tv-iptv";
  const DB_VERSION = 1;
  const MAX_TEXT_BYTES = 30 * 1024 * 1024;
  const MAX_RECENT = 20;
  const HLS_MIME = "application/vnd.apple.mpegurl";
  const state = {
    db: null,
    playlists: [],
    preferences: { key: "preferences", favorites: [], recent: [], view: "all", activePlaylist: "all", groupFilter: "" },
    epg: null,
    currentChannel: null,
    hls: null,
    toastTimer: 0,
    programmeProgressTimer: null,
  };
  const $ = (selector) => document.querySelector(selector);
  const ui = {
    sidebar: $("#sidebar"),
    menuToggle: $("#menu-toggle"),
    search: $("#search-input"),
    sort: $("#sort-select"),
    playlistSelect: $("#playlist-select"),
    channelGroups: $("#channel-groups"),
    channelCount: $("#channel-count"),
    favoriteCount: $("#favorite-count"),
    viewTitle: $("#view-title-text"),
    viewKicker: $("#view-kicker"),
    currentSection: $("#current-section"),
    filterRow: $("#active-filter-row"),
    filterLabel: $("#active-filter-label"),
    player: $("#video-player"),
    playerTitle: $("#player-channel-title"),
    playerPlaceholder: $("#player-placeholder"),
    playerStatus: $("#player-status"),
    nowPlaying: $("#now-playing"),
    recentChannels: $("#recent-channels"),
    toast: $("#toast"),
    importModal: $("#import-modal"),
    channelModal: $("#channel-modal"),
    epgModal: $("#epg-modal"),
    listsModal: $("#lists-modal"),
    playlistFile: $("#playlist-file"),
    epgFile: $("#epg-file"),
  };

  function createId() {
    return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("Este navegador não oferece armazenamento local compatível (IndexedDB)."));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("playlists")) db.createObjectStore("playlists", { keyPath: "id" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
        if (!db.objectStoreNames.contains("epg")) db.createObjectStore("epg", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Não foi possível abrir o armazenamento local."));
      request.onblocked = () => reject(new Error("Feche outras abas da MINHA TV e tente novamente."));
    });
  }

  function dbRequest(storeName, mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = state.db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const request = operation(store);
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("Erro ao acessar os dados locais."));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Não foi possível salvar os dados neste navegador."));
      transaction.onabort = () => reject(transaction.error || new Error("A operação de armazenamento foi cancelada."));
    });
  }

  const getAll = (store) => dbRequest(store, "readonly", (objectStore) => objectStore.getAll());
  const getRecord = (store, key) => dbRequest(store, "readonly", (objectStore) => objectStore.get(key));
  const putRecord = (store, record) => dbRequest(store, "readwrite", (objectStore) => objectStore.put(record));
  const deleteRecord = (store, key) => dbRequest(store, "readwrite", (objectStore) => objectStore.delete(key));

  function showToast(message, kind = "info") {
    ui.toast.textContent = message;
    ui.toast.dataset.kind = kind;
    ui.toast.classList.add("is-visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => ui.toast.classList.remove("is-visible"), 5200);
  }

  function normalized(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
  }

  function escapeAttribute(value) {
    return String(value || "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  }

  function parseAttributes(source) {
    const attributes = {};
    const pattern = /([\w-]+)\s*=\s*(?:"((?:\\.|[^"])*)"|'([^']*)'|([^\s,]+))/g;
    let match;
    while ((match = pattern.exec(source))) {
      attributes[match[1].toLowerCase()] = escapeAttribute(match[2] ?? match[3] ?? match[4] ?? "").replace(/\\"/g, '"');
    }
    return attributes;
  }

  function findTitleSeparator(line) {
    let quote = "";
    let escaped = false;
    for (let index = 8; index < line.length; index += 1) {
      const character = line[index];
      if (escaped) {
        escaped = false;
      } else if (character === "\\" && quote) {
        escaped = true;
      } else if (quote && character === quote) {
        quote = "";
      } else if (!quote && (character === '"' || character === "'")) {
        quote = character;
      } else if (!quote && character === ",") {
        return index;
      }
    }
    return -1;
  }

  function parseM3U(text, baseUrl = "") {
    const source = String(text).replace(/^\uFEFF/, "");
    const lines = source.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length || !/^#EXTM3U(?:\s|$)/i.test(lines[0])) {
      throw new Error("Este arquivo não parece uma playlist M3U com cabeçalho #EXTM3U.");
    }
    const channels = [];
    let pending = null;
    let pendingGroup = "";
    let skipped = 0;

    for (const line of lines.slice(1)) {
      if (/^#EXTINF:/i.test(line)) {
        const comma = findTitleSeparator(line);
        const metadata = comma < 0 ? line.slice(8) : line.slice(8, comma);
        const title = comma < 0 ? "" : line.slice(comma + 1).trim();
        pending = { attributes: parseAttributes(metadata), title };
        pendingGroup = "";
        continue;
      }
      if (/^#EXTGRP:/i.test(line)) {
        pendingGroup = line.slice(line.indexOf(":") + 1).trim();
        continue;
      }
      if (line.startsWith("#")) continue;
      if (!pending) {
        skipped += 1;
        continue;
      }

      let url;
      try {
        url = baseUrl ? new URL(line, baseUrl) : new URL(line);
      } catch {
        skipped += 1;
        pending = null;
        continue;
      }
      if (!["http:", "https:"].includes(url.protocol)) {
        skipped += 1;
        pending = null;
        continue;
      }
      const attributes = pending.attributes;
      const name = (attributes["tvg-name"] || pending.title || attributes["tvg-id"] || url.hostname).trim();
      channels.push({
        id: createId(),
        name,
        tvgName: (attributes["tvg-name"] || "").trim(),
        tvgId: (attributes["tvg-id"] || "").trim(),
        logo: (attributes["tvg-logo"] || "").trim(),
        groupTitle: (attributes["group-title"] || pendingGroup || "Sem grupo").trim() || "Sem grupo",
        url: url.href,
      });
      pending = null;
    }
    if (!channels.length) throw new Error("Nenhum canal com URL HTTP/HTTPS foi encontrado. Verifique se a lista contém #EXTINF e links de stream.");
    return { channels, skipped };
  }

  function parseXmltvDate(value) {
    const match = String(value || "").trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?$/);
    if (!match) return NaN;
    const [, year, month, day, hour, minute, second, sign, offsetHour, offsetMinute] = match;
    const utc = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
    if (!sign) return utc;
    const offset = (+offsetHour * 60 + +offsetMinute) * 60000 * (sign === "+" ? 1 : -1);
    return utc - offset;
  }

  function parseXMLTV(text) {
    const documentXml = new DOMParser().parseFromString(text, "application/xml");
    if (documentXml.querySelector("parsererror") || documentXml.documentElement?.tagName !== "tv") {
      throw new Error("Não foi possível ler o XMLTV. Verifique se o arquivo é um XML válido com elemento <tv>.");
    }
    const channelNames = {};
    documentXml.querySelectorAll("channel[id]").forEach((node) => {
      const names = [...node.querySelectorAll("display-name")].map((name) => name.textContent.trim()).filter(Boolean);
      channelNames[node.getAttribute("id")] = names[0] || node.getAttribute("id");
    });
    const now = Date.now();
    const cutoff = now - 2 * 60 * 60 * 1000;
    const limit = now + 72 * 60 * 60 * 1000;
    const programmes = {};
    documentXml.querySelectorAll("programme[channel][start][stop]").forEach((node) => {
      const start = parseXmltvDate(node.getAttribute("start"));
      const stop = parseXmltvDate(node.getAttribute("stop"));
      if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start || stop < cutoff || start > limit) return;
      const title = node.querySelector("title")?.textContent.trim();
      if (!title) return;
      const channelId = node.getAttribute("channel");
      if (!programmes[channelId]) programmes[channelId] = [];
      programmes[channelId].push({
        start,
        stop,
        title,
        description: node.querySelector("desc")?.textContent.trim() || "",
      });
    });
    Object.values(programmes).forEach((list) => list.sort((a, b) => a.start - b.start));
    const programmeCount = Object.values(programmes).reduce((total, list) => total + list.length, 0);
    if (!programmeCount) throw new Error("O XMLTV não contém programação válida para as próximas 72 horas.");
    return { key: "guide", importedAt: Date.now(), channelNames, programmes, programmeCount };
  }

  function safeImageUrl(value) {
    try {
      const url = new URL(value, document.baseURI);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

  function allChannels() {
    return state.playlists.flatMap((playlist) => playlist.channels.map((channel) => ({ ...channel, playlistId: playlist.id, playlistName: playlist.name })));
  }

  function getChannel(channelId) {
    for (const playlist of state.playlists) {
      const channel = playlist.channels.find((item) => item.id === channelId);
      if (channel) return { ...channel, playlistId: playlist.id, playlistName: playlist.name };
    }
    return null;
  }

  function channelPrograms(channel) {
    if (!state.epg) return [];
    const programmeMap = state.epg.programmes;
    const directId = channel.tvgId && programmeMap[channel.tvgId] ? channel.tvgId : "";
    if (directId) return programmeMap[directId];
    const candidates = [channel.tvgName, channel.name].map(normalized).filter(Boolean);
    const matchingId = Object.entries(state.epg.channelNames || {}).find(([, name]) => candidates.includes(normalized(name)))?.[0];
    return matchingId ? programmeMap[matchingId] || [] : [];
  }

  function currentAndNext(channel) {
    const now = Date.now();
    const list = channelPrograms(channel);
    return {
      current: list.find((programme) => programme.start <= now && programme.stop > now) || null,
      next: list.find((programme) => programme.start > now) || null,
    };
  }

  function timeRange(programme) {
    if (!programme) return "";
    const formatter = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return `${formatter.format(programme.start)}–${formatter.format(programme.stop)}`;
  }

  function visibleChannels() {
    let channels = allChannels();
    const playlistFilter = ui.playlistSelect.value;
    if (playlistFilter !== "all") channels = channels.filter((channel) => channel.playlistId === playlistFilter);
    if (state.preferences.view === "favorites") {
      channels = channels.filter((channel) => state.preferences.favorites.includes(channel.id));
    } else if (state.preferences.view === "recent") {
      const order = new Map(state.preferences.recent.map((id, index) => [id, index]));
      channels = channels.filter((channel) => order.has(channel.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
    } else if (state.preferences.view === "guide") {
      channels = channels.filter((channel) => channelPrograms(channel).length > 0);
    }
    const query = normalized(ui.search.value);
    if (query) {
      channels = channels.filter((channel) =>
        [channel.name, channel.tvgName, channel.tvgId, channel.groupTitle, channel.playlistName]
          .some((value) => normalized(value).includes(query)),
      );
    }
    if (state.preferences.groupFilter) {
      channels = channels.filter((channel) => channel.groupTitle === state.preferences.groupFilter);
    }
    if (state.preferences.view !== "recent") {
      channels.sort((a, b) => {
        if (ui.sort.value === "group") {
          const groupSort = a.groupTitle.localeCompare(b.groupTitle, "pt-BR");
          if (groupSort) return groupSort;
        }
        return a.name.localeCompare(b.name, "pt-BR");
      });
    }
    return channels;
  }

  function makeChannelCard(channel) {
    const article = document.createElement("article");
    article.className = "channel-card";
    article.dataset.channelId = channel.id;
    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "channel-main";
    selectButton.setAttribute("aria-label", `Assistir ${channel.name}${channel.groupTitle ? `, grupo ${channel.groupTitle}` : ""}`);

    const logoBox = document.createElement("span");
    logoBox.className = "channel-logo";
    const logoUrl = safeImageUrl(channel.logo);
    if (logoUrl) {
      const image = document.createElement("img");
      image.src = logoUrl;
      image.alt = "";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => {
        image.remove();
        logoBox.textContent = channel.name.slice(0, 1).toLocaleUpperCase("pt-BR");
      }, { once: true });
      logoBox.append(image);
    } else {
      logoBox.textContent = channel.name.slice(0, 1).toLocaleUpperCase("pt-BR");
    }

    const detail = document.createElement("span");
    detail.className = "channel-details";
    const name = document.createElement("strong");
    name.textContent = channel.name;
    const metadata = document.createElement("small");
    metadata.textContent = channel.playlistName;
    detail.append(name, metadata);
    selectButton.append(logoBox, detail);
    selectButton.addEventListener("click", () => playChannel(channel));

    const schedule = currentAndNext(channel);
    const programme = document.createElement("span");
    programme.className = "channel-programme";
    if (schedule.current) {
      const programmeTitle = document.createElement("strong");
      programmeTitle.textContent = schedule.current.title;
      const progress = document.createElement("progress");
      progress.className = "programme-progress";
      progress.max = 100;
      progress.dataset.start = String(schedule.current.start);
      progress.dataset.stop = String(schedule.current.stop);
      progress.value = Math.min(100, Math.max(0, ((Date.now() - schedule.current.start) / (schedule.current.stop - schedule.current.start)) * 100));
      progress.setAttribute("aria-label", `Progresso de ${schedule.current.title}`);
      programme.append(programmeTitle, progress);
    } else {
      const notAvailable = document.createElement("small");
      notAvailable.textContent = state.epg ? "Sem programação atual" : "EPG não importado";
      programme.append(notAvailable);
    }

    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.className = "favorite-toggle";
    const isFavorite = state.preferences.favorites.includes(channel.id);
    favorite.textContent = isFavorite ? "★" : "☆";
    favorite.title = isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos";
    favorite.setAttribute("aria-label", `${favorite.title}: ${channel.name}`);
    favorite.setAttribute("aria-pressed", String(isFavorite));
    favorite.addEventListener("click", () => toggleFavorite(channel.id));

    article.append(selectButton, programme, favorite);
    if (state.playlists.find((playlist) => playlist.id === channel.playlistId)?.sourceType === "manual") {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "channel-manage";
      edit.textContent = "✎";
      edit.title = `Editar ${channel.name}`;
      edit.setAttribute("aria-label", edit.title);
      edit.addEventListener("click", () => editManualChannel(channel));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "channel-manage";
      remove.textContent = "×";
      remove.title = `Remover ${channel.name}`;
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", () => deleteManualChannel(channel));
      article.append(edit, remove);
    }
    return article;
  }

  function renderChannels() {
    const channels = visibleChannels();
    ui.channelCount.textContent = String(channels.length);
    ui.channelGroups.replaceChildren();
    ui.filterRow.hidden = !state.preferences.groupFilter;
    ui.filterLabel.textContent = state.preferences.groupFilter ? `Grupo: ${state.preferences.groupFilter}` : "";
    ui.viewTitle.textContent = {
      all: "Canais ao vivo",
      favorites: "Seus favoritos",
      recent: "Assistidos recentemente",
      guide: "Guia de programação",
    }[state.preferences.view] || "Canais ao vivo";
    ui.viewKicker.textContent = {
      all: "SUA PROGRAMAÇÃO",
      favorites: "SUA SELEÇÃO",
      recent: "CONTINUE ASSISTINDO",
      guide: "PROGRAMAÇÃO XMLTV",
    }[state.preferences.view] || "SUA PROGRAMAÇÃO";

    if (!channels.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state iptv-empty";
      const icon = document.createElement("span");
      icon.className = "empty-icon";
      icon.textContent = ui.search.value || state.preferences.view !== "all" ? "⌕" : "◉";
      const title = document.createElement("h3");
      const copy = document.createElement("p");
      const action = document.createElement("button");
      action.type = "button";
      action.className = "button button-primary";
      if (ui.search.value) {
        title.textContent = "Nenhum canal encontrado";
        copy.textContent = "Tente outro nome ou grupo de canal.";
        action.hidden = true;
      } else if (state.preferences.view === "favorites") {
        title.textContent = "Seus favoritos aparecem aqui";
        copy.textContent = "Toque na estrela de um canal para adicioná-lo aos favoritos.";
        action.hidden = true;
      } else if (state.preferences.view === "recent") {
        title.textContent = "Ainda não há canais recentes";
        copy.textContent = "Os canais que você assistir ficarão disponíveis nesta lista.";
        action.hidden = true;
      } else if (state.preferences.view === "guide") {
        title.textContent = state.epg ? "Nenhuma programação encontrada" : "Importe um guia XMLTV";
        copy.textContent = state.epg ? "Confira se os IDs tvg-id da sua lista correspondem aos canais do EPG." : "Associe a programação aos seus canais importando um arquivo XMLTV ou uma URL autorizada.";
        action.textContent = "Importar EPG";
        action.addEventListener("click", openEpg);
      } else {
        title.textContent = "Sua TV está pronta para a primeira lista";
        copy.textContent = "Importe um arquivo M3U/M3U8 ou cadastre um canal autorizado. Nenhum canal é incluído por padrão.";
        action.textContent = "＋ Importar lista";
        action.addEventListener("click", openImport);
      }
      empty.append(icon, title, copy, action);
      ui.channelGroups.append(empty);
      syncProgrammeProgressTimer();
      return;
    }

    const groups = new Map();
    channels.forEach((channel) => {
      const group = channel.groupTitle || "Sem grupo";
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(channel);
    });
    [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, "pt-BR")).forEach(([group, members]) => {
      const section = document.createElement("section");
      section.className = "channel-group";
      const heading = document.createElement("h3");
      heading.className = "group-heading";
      const groupButton = document.createElement("button");
      groupButton.type = "button";
      groupButton.className = "group-filter-button";
      groupButton.textContent = group;
      groupButton.title = `Filtrar pelo grupo ${group}`;
      groupButton.addEventListener("click", () => {
        state.preferences.groupFilter = state.preferences.groupFilter === group ? "" : group;
        savePreferences();
        renderChannels();
      });
      const count = document.createElement("span");
      count.className = "group-count";
      count.textContent = String(members.length);
      heading.append(groupButton, count);
      const grid = document.createElement("div");
      grid.className = "channel-list";
      grid.append(...members.map(makeChannelCard));
      section.append(heading, grid);
      ui.channelGroups.append(section);
    });
    syncProgrammeProgressTimer();
  }

  function updateProgrammeProgress() {
    const progressBars = [...ui.channelGroups.querySelectorAll(".programme-progress")];
    if (!progressBars.length) {
      window.clearInterval(state.programmeProgressTimer);
      state.programmeProgressTimer = null;
      return;
    }

    const now = Date.now();
    let hasCurrentProgramme = false;
    progressBars.forEach((progress) => {
      const start = Number(progress.dataset.start);
      const stop = Number(progress.dataset.stop);
      if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) return;
      progress.value = Math.min(100, Math.max(0, ((now - start) / (stop - start)) * 100));
      if (now < stop) hasCurrentProgramme = true;
    });

    if (!hasCurrentProgramme) {
      window.clearInterval(state.programmeProgressTimer);
      state.programmeProgressTimer = null;
    }
  }

  function syncProgrammeProgressTimer() {
    const hasProgressBars = ui.channelGroups.querySelector(".programme-progress");
    if (!hasProgressBars) {
      if (state.programmeProgressTimer !== null) {
        window.clearInterval(state.programmeProgressTimer);
        state.programmeProgressTimer = null;
      }
      return;
    }
    if (state.programmeProgressTimer === null) {
      state.programmeProgressTimer = window.setInterval(updateProgrammeProgress, 30_000);
    }
  }

  function renderRecent() {
    ui.recentChannels.replaceChildren();
    const channels = state.preferences.recent.map(getChannel).filter(Boolean).slice(0, 5);
    if (!channels.length) {
      const message = document.createElement("p");
      message.className = "muted-copy";
      message.textContent = "Os canais que assistir aparecem aqui.";
      ui.recentChannels.append(message);
      return;
    }
    channels.forEach((channel) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "recent-channel";
      const logo = document.createElement("span");
      logo.className = "recent-logo";
      const imageUrl = safeImageUrl(channel.logo);
      if (imageUrl) {
        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = "";
        image.loading = "lazy";
        image.addEventListener("error", () => { image.remove(); logo.textContent = channel.name.slice(0, 1); }, { once: true });
        logo.append(image);
      } else logo.textContent = channel.name.slice(0, 1);
      const name = document.createElement("span");
      name.textContent = channel.name;
      button.append(logo, name);
      button.addEventListener("click", () => playChannel(channel));
      ui.recentChannels.append(button);
    });
  }

  function renderPlaylists() {
    const selected = state.preferences.activePlaylist || ui.playlistSelect.value || "all";
    ui.playlistSelect.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "Todas as listas";
    ui.playlistSelect.append(allOption);
    state.playlists.forEach((playlist) => {
      const option = document.createElement("option");
      option.value = playlist.id;
      option.textContent = playlist.name;
      ui.playlistSelect.append(option);
    });
    ui.playlistSelect.value = state.playlists.some((playlist) => playlist.id === selected) ? selected : "all";
    state.preferences.activePlaylist = ui.playlistSelect.value;

    const sidebar = $("#sidebar-playlists");
    sidebar.replaceChildren();
    if (!state.playlists.length) {
      const empty = document.createElement("p");
      empty.className = "sidebar-empty";
      empty.textContent = "Nenhuma lista importada";
      sidebar.append(empty);
    }
    state.playlists.forEach((playlist) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "playlist-nav-item";
      if (ui.playlistSelect.value === playlist.id) button.classList.add("is-active");
      const dot = document.createElement("span");
      dot.className = "playlist-dot";
      const name = document.createElement("span");
      name.textContent = playlist.name;
      const count = document.createElement("small");
      count.textContent = String(playlist.channels.length);
      button.append(dot, name, count);
      button.addEventListener("click", () => {
        ui.playlistSelect.value = playlist.id;
        state.preferences.activePlaylist = playlist.id;
        state.preferences.groupFilter = "";
        savePreferences();
        renderPlaylists();
        renderChannels();
        closeSidebar();
      });
      sidebar.append(button);
    });
    ui.favoriteCount.textContent = String(state.preferences.favorites.filter((id) => allChannels().some((channel) => channel.id === id)).length);
  }

  function renderPlayerGuide(channel) {
    const { current, next } = currentAndNext(channel);
    ui.nowPlaying.hidden = !current && !next;
    $("#now-title").textContent = current?.title || "Sem programação atual";
    $("#now-times").textContent = current ? timeRange(current) : "";
    $("#now-description").textContent = current?.description || "";
    $("#next-program").hidden = !next;
    $("#next-title").textContent = next?.title || "";
    $("#next-times").textContent = timeRange(next);
  }

  function savePreferences() {
    state.preferences.key = "preferences";
    putRecord("settings", state.preferences).catch((error) => {
      console.error("Não foi possível salvar as preferências.", error);
      showToast("Não foi possível salvar suas preferências no navegador.", "error");
    });
  }

  function render() {
    renderPlaylists();
    renderChannels();
    renderRecent();
  }

  function setView(view) {
    if (!["all", "favorites", "recent", "guide"].includes(view)) return;
    state.preferences.view = view;
    state.preferences.groupFilter = "";
    document.querySelectorAll("[data-view]").forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    ui.currentSection.textContent = { all: "Ao vivo", favorites: "Favoritos", recent: "Recentes", guide: "Guia EPG" }[view];
    savePreferences();
    renderChannels();
    closeSidebar();
  }

  async function importPlaylist(text, name, sourceType, sourceUrl = "") {
    const parsed = parseM3U(text, sourceUrl);
    const playlist = {
      id: createId(),
      name: name.trim() || "Minha lista",
      sourceType,
      sourceUrl,
      importedAt: Date.now(),
      channels: parsed.channels,
    };
    await putRecord("playlists", playlist);
    state.playlists.push(playlist);
    state.preferences.activePlaylist = playlist.id;
    state.preferences.view = "all";
    state.preferences.groupFilter = "";
    setViewWithoutSave("all");
    render();
    closeModal(ui.importModal);
    const skipped = parsed.skipped ? ` ${parsed.skipped} linha(s) sem canal HTTP/HTTPS foram ignoradas.` : "";
    showToast(`Lista "${playlist.name}" importada: ${playlist.channels.length} canais.${skipped}`, parsed.skipped ? "warning" : "success");
  }

  function setViewWithoutSave(view) {
    state.preferences.view = view;
    document.querySelectorAll("[data-view]").forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    ui.currentSection.textContent = { all: "Ao vivo", favorites: "Favoritos", recent: "Recentes", guide: "Guia EPG" }[view];
  }

  async function readTextFile(file, label) {
    if (!file) throw new Error(`Selecione um arquivo ${label}.`);
    if (file.size > MAX_TEXT_BYTES) throw new Error("O arquivo excede o limite de 30 MB para importação no navegador.");
    return file.text();
  }

  async function fetchText(urlText, label) {
    let url;
    try {
      url = new URL(urlText);
    } catch {
      throw new Error("Informe uma URL válida, começando com https:// ou http://.");
    }
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Use uma URL HTTP ou HTTPS.");
    if (location.protocol === "https:" && url.protocol === "http:") {
      throw new Error("O navegador bloqueia URLs HTTP em uma página HTTPS. Use uma URL HTTPS ou importe o arquivo local.");
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(url.href, { mode: "cors", credentials: "omit", signal: controller.signal });
      if (!response.ok) throw new Error(`O servidor respondeu HTTP ${response.status}.`);
      const length = Number(response.headers.get("content-length") || 0);
      if (length > MAX_TEXT_BYTES) throw new Error("A lista excede o limite de 30 MB para importação no navegador.");
      const text = await response.text();
      if (text.length > MAX_TEXT_BYTES) throw new Error("A lista excede o limite de 30 MB para importação no navegador.");
      return { text, url: response.url || url.href };
    } catch (error) {
      if (error.name === "AbortError") throw new Error("A solicitação excedeu 25 segundos. Tente novamente ou use um arquivo local.");
      if (error instanceof TypeError) {
        throw new Error(`Não foi possível buscar ${label}. O servidor pode bloquear CORS ou estar indisponível; baixe o arquivo e importe-o localmente.`);
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function importEpg(text, sourceName) {
    const epg = parseXMLTV(text);
    epg.sourceName = sourceName || "Guia XMLTV";
    await putRecord("epg", epg);
    state.epg = epg;
    renderChannels();
    closeModal(ui.epgModal);
    showToast(`Guia importado: ${epg.programmeCount} programas nas próximas 72 horas.`, "success");
  }

  async function persistPlaylist(playlist) {
    await putRecord("playlists", playlist);
    const index = state.playlists.findIndex((item) => item.id === playlist.id);
    if (index < 0) state.playlists.push(playlist);
    else state.playlists[index] = playlist;
    render();
  }

  async function addManualChannel(event) {
    event.preventDefault();
    $("#channel-error").textContent = "";
    const name = $("#manual-channel-name").value.trim();
    const urlText = $("#manual-channel-url").value.trim();
    const logoText = $("#manual-channel-logo").value.trim();
    let url;
    try {
      url = new URL(urlText);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    } catch {
      $("#channel-error").textContent = "Informe uma URL HTTP ou HTTPS válida para o stream.";
      return;
    }
    let logo = "";
    if (logoText) {
      try {
        const logoUrl = new URL(logoText);
        if (!["http:", "https:"].includes(logoUrl.protocol)) throw new Error();
        logo = logoUrl.href;
      } catch {
        $("#channel-error").textContent = "A URL do logo deve começar com https:// ou http://.";
        return;
      }
    }
    const groupTitle = $("#manual-channel-group").value.trim() || "Canais adicionados";
    const editId = $("#channel-edit-id").value;
    const existingPlaylist = state.playlists.find((item) => item.sourceType === "manual");
    const playlist = existingPlaylist
      ? { ...existingPlaylist, channels: [...existingPlaylist.channels] }
      : { id: createId(), name: "Canais adicionados", sourceType: "manual", sourceUrl: "", importedAt: Date.now(), channels: [] };
    const channel = {
      id: editId || createId(),
      name,
      tvgName: name,
      tvgId: "",
      logo,
      groupTitle,
      url: url.href,
    };
    if (editId) {
      playlist.channels = playlist.channels.map((item) => item.id === editId ? channel : item);
    } else {
      playlist.channels.push(channel);
    }
    try {
      await persistPlaylist(playlist);
      state.preferences.activePlaylist = playlist.id;
      state.preferences.view = "all";
      setViewWithoutSave("all");
      savePreferences();
      render();
      closeModal(ui.channelModal);
      $("#channel-form").reset();
      showToast(editId ? "Canal atualizado." : "Canal adicionado à sua lista.", "success");
    } catch (error) {
      console.error("Não foi possível salvar o canal.", error);
      $("#channel-error").textContent = "Não foi possível salvar. O armazenamento local pode estar indisponível ou cheio.";
    }
  }

  function editManualChannel(channel) {
    $("#channel-form").reset();
    $("#channel-error").textContent = "";
    $("#channel-edit-id").value = channel.id;
    $("#channel-modal-title").textContent = "Editar canal";
    $("#manual-channel-name").value = channel.name;
    $("#manual-channel-url").value = channel.url;
    $("#manual-channel-group").value = channel.groupTitle;
    $("#manual-channel-logo").value = channel.logo;
    openModal(ui.channelModal);
  }

  async function deleteManualChannel(channel) {
    if (!confirm(`Remover "${channel.name}" da sua lista?`)) return;
    const playlist = state.playlists.find((item) => item.id === channel.playlistId);
    if (!playlist) return;
    const updatedPlaylist = { ...playlist, channels: playlist.channels.filter((item) => item.id !== channel.id) };
    try {
      await persistPlaylist(updatedPlaylist);
      state.preferences.favorites = state.preferences.favorites.filter((id) => id !== channel.id);
      state.preferences.recent = state.preferences.recent.filter((id) => id !== channel.id);
      if (state.currentChannel?.id === channel.id) stopPlayer();
      savePreferences();
      showToast(`Canal "${channel.name}" removido.`);
    } catch (error) {
      console.error("Não foi possível remover o canal.", error);
      showToast("Não foi possível remover este canal.", "error");
    }
  }

  function addToRecent(channelId) {
    state.preferences.recent = [channelId, ...state.preferences.recent.filter((id) => id !== channelId)].slice(0, MAX_RECENT);
    savePreferences();
    renderRecent();
  }

  function toggleFavorite(channelId) {
    const favorites = state.preferences.favorites;
    state.preferences.favorites = favorites.includes(channelId)
      ? favorites.filter((id) => id !== channelId)
      : [...favorites, channelId];
    savePreferences();
    renderPlaylists();
    renderChannels();
    showToast(state.preferences.favorites.includes(channelId) ? "Canal adicionado aos favoritos." : "Canal removido dos favoritos.");
  }

  async function playChannel(channel) {
    state.currentChannel = channel;
    ui.player.pause();
    if (state.hls) {
      state.hls.destroy();
      state.hls = null;
    }
    ui.player.removeAttribute("src");
    ui.player.load();
    ui.playerTitle.textContent = channel.name;
    ui.playerPlaceholder.hidden = true;
    ui.playerStatus.textContent = `Carregando ${channel.name}…`;
    ui.playerStatus.dataset.kind = "info";
    renderPlayerGuide(channel);
    addToRecent(channel.id);
    renderChannels();

    const source = channel.url;
    const isHls = /\.m3u8(?:$|[?#])/i.test(source);
    if (isHls && window.Hls && window.Hls.isSupported()) {
      state.hls = new window.Hls({ enableWorker: true, lowLatencyMode: true });
      state.hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          state.hls?.destroy();
          state.hls = null;
          ui.playerStatus.textContent = "Não foi possível reproduzir o stream. Verifique o link, CORS do servidor e autorização.";
          ui.playerStatus.dataset.kind = "error";
        }
      });
      state.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        ui.playerStatus.textContent = `Reproduzindo ${channel.name}`;
        ui.playerStatus.dataset.kind = "success";
        ui.player.play().catch(() => {});
      });
      state.hls.loadSource(source);
      state.hls.attachMedia(ui.player);
      return;
    }
    if (isHls && ui.player.canPlayType(HLS_MIME)) {
      ui.player.src = source;
      ui.player.load();
      ui.player.play().catch(() => {
        ui.playerStatus.textContent = "Toque em reproduzir. A disponibilidade do stream depende do servidor.";
      });
      return;
    }
    if (isHls && !window.Hls) {
      ui.playerStatus.textContent = "O suporte HLS não foi carregado. Verifique sua conexão e tente novamente.";
      ui.playerStatus.dataset.kind = "error";
      showToast("A biblioteca de reprodução HLS não carregou. Verifique a conexão do navegador.", "error");
      return;
    }
    ui.player.src = source;
    ui.player.load();
    ui.player.play().catch(() => {
      ui.playerStatus.textContent = "Toque em reproduzir. O stream pode exigir interação ou não ser compatível com este navegador.";
    });
  }

  function openImport() {
    $("#import-error").textContent = "";
    openModal(ui.importModal);
  }

  function openEpg() {
    $("#epg-error").textContent = "";
    openModal(ui.epgModal);
  }

  function openModal(modal) {
    modal.hidden = false;
    document.body.classList.add("modal-open");
    modal.querySelector("button, input")?.focus();
  }

  function closeModal(modal) {
    modal.hidden = true;
    if ([ui.importModal, ui.channelModal, ui.epgModal, ui.listsModal].every((item) => item.hidden)) document.body.classList.remove("modal-open");
  }

  function closeSidebar() {
    ui.sidebar.classList.remove("is-open");
    ui.menuToggle.setAttribute("aria-expanded", "false");
  }

  async function deletePlaylist(id) {
    const playlist = state.playlists.find((item) => item.id === id);
    if (!playlist || !confirm(`Remover a lista "${playlist.name}" e seus ${playlist.channels.length} canais?`)) return;
    try {
      await deleteRecord("playlists", id);
      state.playlists = state.playlists.filter((item) => item.id !== id);
      state.preferences.favorites = state.preferences.favorites.filter((favoriteId) => !playlist.channels.some((channel) => channel.id === favoriteId));
      state.preferences.recent = state.preferences.recent.filter((recentId) => !playlist.channels.some((channel) => channel.id === recentId));
      if (state.preferences.activePlaylist === id) state.preferences.activePlaylist = "all";
      if (state.currentChannel && playlist.channels.some((channel) => channel.id === state.currentChannel.id)) stopPlayer();
      savePreferences();
      render();
      renderManagedLists();
      showToast(`Lista "${playlist.name}" removida.`);
    } catch (error) {
      console.error("Não foi possível remover a lista.", error);
      showToast("Não foi possível remover esta lista.", "error");
    }
  }

  function stopPlayer() {
    ui.player.pause();
    if (state.hls) state.hls.destroy();
    state.hls = null;
    ui.player.removeAttribute("src");
    ui.player.load();
    state.currentChannel = null;
    ui.playerTitle.textContent = "Escolha um canal";
    ui.playerPlaceholder.hidden = false;
    ui.playerStatus.textContent = "Adicione uma lista M3U ou um canal autorizado para começar.";
    ui.nowPlaying.hidden = true;
  }

  function renderManagedLists() {
    const container = $("#managed-lists");
    container.replaceChildren();
    if (!state.playlists.length) {
      const empty = document.createElement("p");
      empty.className = "muted-copy";
      empty.textContent = "Ainda não há listas importadas.";
      container.append(empty);
      return;
    }
    state.playlists.forEach((playlist) => {
      const row = document.createElement("div");
      row.className = "managed-list";
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = playlist.name;
      const count = document.createElement("small");
      count.textContent = `${playlist.channels.length} canais • ${playlist.sourceType === "url" ? "URL" : playlist.sourceType === "manual" ? "Manual" : "Arquivo"}`;
      details.append(name, count);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button button-quiet remove-list";
      remove.textContent = "Remover";
      remove.addEventListener("click", () => deletePlaylist(playlist.id));
      row.append(details, remove);
      container.append(row);
    });
  }

  async function init() {
    try {
      state.db = await openDatabase();
      const [playlists, preferences, epg] = await Promise.all([
        getAll("playlists"),
        getRecord("settings", "preferences"),
        getRecord("epg", "guide"),
      ]);
      state.playlists = playlists;
      if (preferences) state.preferences = { ...state.preferences, ...preferences };
      state.epg = epg || null;
      const knownIds = new Set(allChannels().map((channel) => channel.id));
      state.preferences.favorites = state.preferences.favorites.filter((id) => knownIds.has(id));
      state.preferences.recent = state.preferences.recent.filter((id) => knownIds.has(id));
      ui.playlistSelect.value = state.preferences.activePlaylist || "all";
      setViewWithoutSave(state.preferences.view || "all");
      render();
      if (state.epg) showToast(`Guia EPG carregado: ${state.epg.sourceName || "XMLTV"}.`);
    } catch (error) {
      console.error("Não foi possível iniciar o armazenamento local.", error);
      showToast(error.message || "Não foi possível inicializar o armazenamento local.", "error");
      render();
    }
  }

  $("#open-import").addEventListener("click", openImport);
  $("#welcome-import").addEventListener("click", openImport);
  $("#open-add-channel").addEventListener("click", () => {
    $("#channel-form").reset();
    $("#channel-edit-id").value = "";
    $("#channel-modal-title").textContent = "Adicionar canal";
    openModal(ui.channelModal);
  });
  $("#open-epg").addEventListener("click", openEpg);
  $("#open-epg-secondary").addEventListener("click", openEpg);
  $("#manage-lists").addEventListener("click", () => {
    renderManagedLists();
    openModal(ui.listsModal);
  });
  $("#channel-form").addEventListener("submit", addManualChannel);
  $("#clear-filter").addEventListener("click", () => {
    state.preferences.groupFilter = "";
    savePreferences();
    renderChannels();
  });
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
  document.querySelectorAll("[data-view-link]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.viewLink)));
  document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", () => {
    document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal);
  }));
  document.querySelectorAll(".modal-backdrop").forEach((modal) => modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal(modal);
  }));
  $("#menu-toggle").addEventListener("click", () => {
    const open = ui.sidebar.classList.toggle("is-open");
    ui.menuToggle.setAttribute("aria-expanded", String(open));
  });
  ui.playlistSelect.addEventListener("change", () => {
    state.preferences.activePlaylist = ui.playlistSelect.value;
    state.preferences.groupFilter = "";
    savePreferences();
    renderPlaylists();
    renderChannels();
  });
  ui.search.addEventListener("input", renderChannels);
  ui.sort.addEventListener("change", renderChannels);
  $("#playlist-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    $("#playlist-file-name").textContent = file ? file.name : "Os canais e grupos serão lidos do arquivo.";
    if (file && !$("#playlist-name-file").value.trim()) $("#playlist-name-file").value = file.name.replace(/\.(m3u8?|txt)$/i, "");
  });
  $("#epg-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    $("#epg-file-name").textContent = file ? file.name : "Guia de programação no formato XMLTV.";
    if (!file) return;
    $("#epg-error").textContent = "";
    try {
      await importEpg(await readTextFile(file, "XMLTV"), file.name);
    } catch (error) {
      $("#epg-error").textContent = error.message;
    } finally {
      event.target.value = "";
    }
  });
  $("#playlist-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    $("#import-error").textContent = "";
    try {
      await importPlaylist(await readTextFile(file, "M3U/M3U8"), $("#playlist-name-file").value || file.name.replace(/\.(m3u8?|txt)$/i, ""), "file", document.baseURI);
      event.target.value = "";
      $("#playlist-name-file").value = "";
      $("#playlist-file-name").textContent = "Os canais e grupos serão lidos do arquivo.";
    } catch (error) {
      $("#import-error").textContent = error.message;
      event.target.value = "";
    }
  });
  $("#import-url").addEventListener("click", async () => {
    const button = $("#import-url");
    const urlText = $("#playlist-url").value.trim();
    $("#import-error").textContent = "";
    button.disabled = true;
    button.textContent = "Buscando lista…";
    try {
      const response = await fetchText(urlText, "a lista");
      const url = new URL(response.url);
      await importPlaylist(response.text, $("#playlist-name-url").value || url.pathname.split("/").pop() || "Lista por URL", "url", url.href);
      $("#playlist-url").value = "";
      $("#playlist-name-url").value = "";
    } catch (error) {
      $("#import-error").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Buscar e importar lista";
    }
  });
  $("#import-epg-url").addEventListener("click", async () => {
    const button = $("#import-epg-url");
    $("#epg-error").textContent = "";
    button.disabled = true;
    button.textContent = "Buscando guia…";
    try {
      const url = $("#epg-url").value.trim();
      const response = await fetchText(url, "o guia EPG");
      await importEpg(response.text, new URL(response.url).pathname.split("/").pop() || "Guia por URL");
      $("#epg-url").value = "";
    } catch (error) {
      $("#epg-error").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Buscar guia";
    }
  });
  document.querySelectorAll(".import-tab").forEach((tab) => {
    if (tab.id === "file-tab" || tab.id === "url-tab") {
      tab.addEventListener("click", () => {
        const isFile = tab.id === "file-tab";
        $("#file-tab").classList.toggle("is-selected", isFile);
        $("#url-tab").classList.toggle("is-selected", !isFile);
        $("#file-tab").setAttribute("aria-selected", String(isFile));
        $("#url-tab").setAttribute("aria-selected", String(!isFile));
        $("#file-import-panel").hidden = !isFile;
        $("#url-import-panel").hidden = isFile;
      });
    }
  });
  document.querySelectorAll("[data-epg-mode]").forEach((tab) => tab.addEventListener("click", () => {
    const mode = tab.dataset.epgMode;
    document.querySelectorAll("[data-epg-mode]").forEach((button) => {
      const selected = button.dataset.epgMode === mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-selected", String(selected));
    });
    document.querySelectorAll("[data-epg-panel]").forEach((panel) => { panel.hidden = panel.dataset.epgPanel !== mode; });
  }));
  ui.player.addEventListener("playing", () => {
    ui.playerStatus.textContent = `Reproduzindo ${state.currentChannel?.name || "canal"}`;
    ui.playerStatus.dataset.kind = "success";
  });
  ui.player.addEventListener("error", () => {
    if (!state.currentChannel) return;
    ui.playerStatus.textContent = "Não foi possível reproduzir o stream. Verifique o link, CORS do servidor e autorização.";
    ui.playerStatus.dataset.kind = "error";
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal);
      closeSidebar();
    }
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      ui.search.focus();
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && document.activeElement.matches(".channel-main")) {
      const buttons = [...document.querySelectorAll(".channel-main")];
      const index = buttons.indexOf(document.activeElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = buttons[index + step];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
    if (["ChannelDown", "PageDown", "End", "ChannelUp", "PageUp", "Home"].includes(event.key)) {
      const buttons = [...document.querySelectorAll(".channel-main")];
      if (!buttons.length) return;
      event.preventDefault();
      const index = Math.max(0, buttons.indexOf(document.activeElement));
      let nextIndex = index;
      if (event.key === "ChannelDown" || event.key === "PageDown") nextIndex = Math.min(buttons.length - 1, index + 1);
      if (event.key === "ChannelUp" || event.key === "PageUp") nextIndex = Math.max(0, index - 1);
      if (event.key === "End") nextIndex = buttons.length - 1;
      if (event.key === "Home") nextIndex = 0;
      buttons[nextIndex].focus();
    }
    if (event.key === "ArrowLeft" && document.activeElement.matches(".channel-main")) {
      event.preventDefault();
      $("#search-input").focus();
    }
    if (event.key === "ArrowRight" && document.activeElement.matches(".channel-main")) {
      event.preventDefault();
      $("#video-player").focus();
    }
  });

  init();
})();
