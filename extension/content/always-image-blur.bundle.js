(() => {
  // content/blur-session.mjs
  var BlurSession = class {
    #doc;
    #canAnalyze;
    #refreshTimer;
    #moveFrame;
    #classifyImage;
    #selectImage;
    #classify;
    #currentAuthority;
    #profile;
    #items = /* @__PURE__ */ new Map();
    #active = false;
    #started = false;
    #url;
    #observer;
    #resize;
    #navigation;
    #busy = false;
    #queued = false;
    #epoch = 0;
    #overflow = 0;
    #timeout;
    #max;
    #coverUnclassified;
    #maskImage;
    #selectAnalysis;
    #hasSensitiveDescription;
    #observerState = "NOT_ATTEMPTED";
    #resizeState = "NOT_ATTEMPTED";
    #listeners = [];
    #scans = 0;
    #pendingModelTasks = 0;
    #callbacks = 0;
    #layerOwner;
    #parallelism;
    #imageList;
    #imageOnly;
    constructor(document2, { classify, classifyImage, selectImage = () => true, selectAnalysis = selectImage, maskImage = () => {
    }, hasSensitiveDescription = () => false, canAnalyze = () => true, profile, canApply = () => false, timeoutMs = 3e3, maxTargets = 128, coverUnclassified = true, imageOnly = false, layerOwner, parallelism = 1, scanDelayMs = 120 } = {}) {
      if (!profile || typeof profile.id !== "string" || !profile.id || !/^[a-f0-9]{64}$/.test(profile.sha256) || profile.level !== "HIGH") throw Error("INVALID_BLUR_PROFILE");
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 6e4 || !Number.isSafeInteger(maxTargets) || maxTargets < 1 || maxTargets > 512) throw Error("INVALID_BLUR_LIMIT");
      if (!Number.isSafeInteger(parallelism) || parallelism < 1 || parallelism > 4) throw Error("INVALID_BLUR_PARALLELISM");
      this.#doc = document2;
      this.#classifyImage = classifyImage;
      this.#selectImage = selectImage;
      this.#canAnalyze = canAnalyze;
      this.#classify = classify;
      this.#currentAuthority = canApply;
      this.#profile = Object.freeze({ ...profile });
      this.#timeout = timeoutMs;
      this.#max = maxTargets;
      this.#coverUnclassified = coverUnclassified;
      this.#maskImage = maskImage;
      this.#selectAnalysis = selectAnalysis;
      this.#hasSensitiveDescription = hasSensitiveDescription;
      this.#layerOwner = layerOwner;
      this.#imageOnly = imageOnly;
      this.#parallelism = parallelism;
      this.refresh = () => {
        if (!this.#active || this.#queued) return;
        this.#queued = true;
        this.#refreshTimer = setTimeout(() => {
          this.#refreshTimer = null;
          this.#queued = false;
          if (this.#active) this.scan();
        }, scanDelayMs);
      };
      this.move = () => {
        if (!this.#current() || this.#moveFrame != null) return;
        this.#moveFrame = this.#doc.defaultView.requestAnimationFrame(() => this.#callback(() => {
          this.#moveFrame = null;
          if (this.#current()) {
            for (const row of this.#items.values()) this.#position(row);
            this.refresh();
          }
        }));
      };
      this.hide = () => this.invalidate();
      this.route = () => {
        this.#current();
      };
      for (const key of ["refresh", "move", "hide", "route"]) {
        const callback = this[key];
        this[key] = (...args) => this.#callback(() => callback(...args));
      }
    }
    #current() {
      if (!this.#active) return false;
      let current = false;
      try {
        const v = this.#currentAuthority();
        if (v && typeof v.then === "function") Promise.resolve(v).catch(() => {
        });
        else current = this.#active && v === true && this.#doc.defaultView?.document === this.#doc && this.#doc.location.href === this.#url;
      } catch {
      }
      if (!current) this.invalidate();
      return current;
    }
    #key(image) {
      return JSON.stringify([image.currentSrc, image.src, image.srcset, image.sizes, image.naturalWidth, image.naturalHeight, this.#hasSensitiveDescription(image)]);
    }
    #valid(row) {
      return this.#current() && this.#items.get(row.image) === row && row.image.ownerDocument === this.#doc && row.image.isConnected && row.key === this.#key(row.image);
    }
    #callback(work) {
      this.#callbacks++;
      try {
        return work();
      } finally {
        this.#callbacks--;
      }
    }
    #listen(target, type, callback, capture = false) {
      const entry = { target, type, callback, capture, removed: false };
      this.#listeners.push(entry);
      target.addEventListener(type, callback, capture);
    }
    #termination() {
      const observer_stopped = ["NOT_ATTEMPTED", "CONSTRUCTED", "STOPPED"].includes(this.#observerState), resize_stopped = ["NOT_ATTEMPTED", "CONSTRUCTED", "STOPPED"].includes(this.#resizeState);
      const listeners_pending = this.#listeners.filter((e) => !e.removed).length, target_listeners_pending = [...this.#items.values()].reduce((n, r) => n + (r.imageListener ? 1 : 0) + (r.coverListener ? 1 : 0), 0);
      return {
        scan_in_progress: this.#scans > 0,
        scan_scheduled: this.#queued,
        position_scheduled: this.#moveFrame != null,
        analysis_loop_in_progress: this.#busy,
        pending_model_tasks: this.#pendingModelTasks,
        callbacks_in_progress: this.#callbacks,
        observer_stopped,
        resize_stopped,
        listeners_pending,
        target_listeners_pending,
        locally_quiescent: !this.#active && !this.#scans && !this.#queued && this.#moveFrame == null && !this.#busy && !this.#pendingModelTasks && !this.#callbacks && observer_stopped && resize_stopped && !listeners_pending && !target_listeners_pending
      };
    }
    #remove(row) {
      if (row.removing) return false;
      row.removing = true;
      try {
        let clean = true;
        try {
          row.controller.abort();
        } catch {
          clean = false;
        }
        try {
          this.#maskImage(row.image, false);
        } catch {
          clean = false;
        }
        if (row.imageListener) try {
          row.image.removeEventListener("click", row.click, true);
          row.imageListener = false;
        } catch {
          clean = false;
        }
        if (row.coverListener) try {
          row.cover.removeEventListener("click", row.click);
          row.coverListener = false;
        } catch {
          clean = false;
        }
        try {
          this.#resize?.unobserve(row.image);
        } catch {
          clean = false;
        }
        if (row.cover.ownerDocument !== this.#doc) return false;
        try {
          row.cover.remove();
          return !row.cover.parentNode && clean;
        } catch {
          return false;
        }
      } finally {
        row.removing = false;
      }
    }
    #position(row) {
      if (this.#imageOnly || row.cover.ownerDocument !== this.#doc) return;
      if (!this.#coverUnclassified && (!row.cover.isConnected || row.status !== "SENSITIVE")) return;
      const image = row.image, rect = image.getBoundingClientRect();
      const win = this.#doc.defaultView;
      const visible = image.ownerDocument === this.#doc && image.isConnected && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < win.innerHeight && rect.right > 0 && rect.left < win.innerWidth && win.getComputedStyle(image).visibility !== "hidden";
      for (const [key, value] of Object.entries({ left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px" })) if (row.cover.style[key] !== value) row.cover.style[key] = value;
      const hidden = !visible || row.revealed || row.status === "SAFE" || !this.#coverUnclassified && row.status !== "SENSITIVE";
      if (row.cover.hidden !== hidden) row.cover.hidden = hidden;
      if (hidden && row.cover.style.display !== "none") row.cover.style.setProperty("display", "none", "important");
      else if (!hidden && row.cover.style.display === "none") row.cover.style.removeProperty("display");
    }
    #ensureCover(row) {
      if (this.#imageOnly) return this.#valid(row);
      if (row.cover.ownerDocument !== this.#doc) {
        row.status = "FAILED";
        row.error = "OVERLAY_DOCUMENT_CHANGED";
        return false;
      }
      if (row.cover.isConnected) return true;
      if (!this.#valid(row)) return false;
      try {
        this.#doc.documentElement.append(row.cover);
      } catch {
        row.status = "FAILED";
        row.error = "OVERLAY_UNAVAILABLE";
        return false;
      }
      if (!this.#valid(row)) {
        if (this.#remove(row)) this.#items.delete(row.image);
        else this.#items.set(row.image, row);
        return false;
      }
      return this.#paint(row);
    }
    #paint(row) {
      if (!this.#valid(row)) return false;
      if (this.#imageOnly) {
        this.#maskImage(row.image, !row.revealed && row.status === "SENSITIVE");
        return this.#valid(row);
      }
      if (row.cover.ownerDocument !== this.#doc || !row.cover.isConnected) return false;
      this.#maskImage(row.image, !row.revealed && (row.status === "SENSITIVE" || this.#coverUnclassified && row.status !== "SAFE"));
      row.cover.dataset.focurveBlurStatus = row.status;
      const failed = row.status === "FAILED";
      row.cover.textContent = failed ? "\uC774\uBBF8\uC9C0 \uBD84\uC11D \uC2E4\uD328 \xB7 \uD074\uB9AD \uBCF4\uAE30 / \uB2E4\uC2DC \uAC00\uB9BC" : row.status === "PENDING" ? "\uC774\uBBF8\uC9C0 \uBD84\uC11D \uB300\uAE30 \xB7 \uD074\uB9AD \uBCF4\uAE30" : "\uAC00\uB824\uC9C4 \uC774\uBBF8\uC9C0 \xB7 \uD074\uB9AD \uBCF4\uAE30";
      row.cover.style.background = row.status === "SENSITIVE" ? "rgba(235,235,235,.12)" : "#ddd";
      row.cover.style.backdropFilter = row.status === "SENSITIVE" && this.#coverUnclassified ? "blur(48px)" : "none";
      this.#position(row);
      return this.#valid(row) && row.cover.isConnected;
    }
    start() {
      if (this.#started) throw Error("BLUR_ALREADY_STARTED");
      this.#started = true;
      this.#url = this.#doc.location.href;
      this.#active = true;
      if (!this.#current()) {
        this.invalidate();
        return this.inspect();
      }
      const win = this.#doc.defaultView;
      this.#navigation = win.navigation;
      if (this.#navigation) this.#listen(this.#navigation, "currententrychange", this.route);
      this.#listen(win, "yt-navigate-finish", this.route);
      this.#observerState = "UNCONFIRMED";
      this.#observer = new win.MutationObserver((records) => this.#callback(() => {
        const relevant = records.filter((record) => !record.target.closest?.('[data-focurve-ui="blur"]') && (record.type !== "childList" || [...record.addedNodes, ...record.removedNodes].some((node) => node.dataset?.focurveUi !== "blur")));
        if (!this.#coverUnclassified && relevant.some((record) => record.type === "childList" && [...record.addedNodes, ...record.removedNodes].some((node) => node.matches?.("img") || node.querySelector?.("img")))) this.#imageList = void 0;
        if (relevant.length) this.refresh();
      }));
      this.#observerState = "CONSTRUCTED";
      this.#resizeState = "UNCONFIRMED";
      this.#resize = new win.ResizeObserver(this.move);
      this.#resizeState = "CONSTRUCTED";
      this.#observerState = "UNCONFIRMED";
      this.#observer.observe(this.#doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcset", "sizes", "style", "class", "alt", "title", "aria-label"] });
      this.#observerState = "ATTACHED";
      this.#listen(this.#doc, "load", this.refresh, true);
      this.#listen(this.#doc, "visibilitychange", this.refresh);
      this.#listen(win, "scroll", this.move, true);
      this.#listen(win, "resize", this.move);
      for (const event of ["pagehide", "popstate", "hashchange"]) this.#listen(win, event, this.hide);
      return this.scan();
    }
    scan() {
      this.#scans++;
      try {
        return this.#scan();
      } finally {
        this.#scans--;
      }
    }
    #scan() {
      if (!this.#current()) {
        this.invalidate();
        return this.inspect();
      }
      this.#observerState = "UNCONFIRMED";
      this.#observer.disconnect();
      this.#observerState = "STOPPED";
      this.#overflow = 0;
      try {
        for (const [image, row] of this.#items) if (image.ownerDocument !== this.#doc || !image.isConnected || row.key !== this.#key(image) || !this.#coverUnclassified && row.status !== "SENSITIVE" && this.#selectImage(image) !== true) {
          if (this.#remove(row)) this.#items.delete(image);
          else row.status = "FAILED";
        }
        const images = this.#coverUnclassified ? this.#doc.querySelectorAll("img") : this.#imageList ??= this.#doc.querySelectorAll("img");
        for (const image of images) {
          if (!image.isConnected || image.ownerDocument !== this.#doc) continue;
          if (!this.#current()) break;
          if (image.closest("[data-focurve-ui], [data-focurve-restriction]")) continue;
          if (!this.#items.has(image) && this.#selectImage(image) !== true) continue;
          if (this.#items.has(image)) {
            const row2 = this.#items.get(image);
            if ((this.#coverUnclassified || row2.status === "SENSITIVE") && this.#ensureCover(row2)) this.#position(row2);
            continue;
          }
          if (this.#items.size >= this.#max) {
            this.#overflow++;
            continue;
          }
          const cover = this.#doc.createElement("button");
          if (!this.#current()) break;
          cover.type = "button";
          cover.dataset.focurveUi = "blur";
          cover.setAttribute("aria-label", "\uAC00\uB824\uC9C4 \uC774\uBBF8\uC9C0 \uBCF4\uAE30");
          if (this.#layerOwner) cover.dataset.focurveBlurOwner = this.#layerOwner;
          cover.style.cssText = "position:fixed;z-index:2147483646;border:0;margin:0;padding:0;overflow:hidden;color:#111;font:14px sans-serif;cursor:pointer;box-sizing:border-box";
          const status = this.#hasSensitiveDescription(image) ? "SENSITIVE" : "PENDING";
          const row = { image, cover, key: this.#key(image), status, revealed: false, controller: new AbortController() };
          row.click = (event) => this.#callback(() => {
            if (row.status === "SAFE" || !this.#coverUnclassified && row.status !== "SENSITIVE" || !this.#valid(row)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            row.revealed = !row.revealed;
            this.#paint(row);
          });
          this.#items.set(image, row);
          if (!this.#imageOnly) {
            row.coverListener = true;
            cover.addEventListener("click", row.click);
          }
          row.imageListener = true;
          image.addEventListener("click", row.click, true);
          if (!this.#valid(row)) {
            this.invalidate();
            break;
          }
          if (!this.#imageOnly && (this.#coverUnclassified || status === "SENSITIVE")) this.#doc.documentElement.append(cover);
          if (!this.#valid(row)) {
            if (this.#remove(row)) this.#items.delete(image);
            else this.#items.set(image, row);
            this.invalidate();
            break;
          }
          this.#resizeState = "UNCONFIRMED";
          this.#resize.observe(image);
          this.#resizeState = "ATTACHED";
          this.#paint(row);
        }
      } finally {
        if (this.#active) {
          this.#observerState = "UNCONFIRMED";
          this.#observer.observe(this.#doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcset", "sizes", "style", "class", "alt", "title", "aria-label"] });
          this.#observerState = "ATTACHED";
        }
      }
      if (!this.#current()) this.invalidate();
      this.#drain();
      return this.inspect();
    }
    async #analyze(row) {
      const controller = row.controller;
      this.#pendingModelTasks++;
      const task = (async () => {
        if (!row.image.complete || !row.image.naturalWidth) await row.image.decode();
        if (controller.signal.aborted || !this.#valid(row)) throw Error("STALE_IMAGE");
        if (typeof this.#classifyImage === "function") return this.#classifyImage(row.image, { signal: controller.signal, profile: this.#profile });
        const canvas = this.#doc.createElement("canvas"), scale = Math.min(1, 512 / Math.max(row.image.naturalWidth, row.image.naturalHeight));
        canvas.width = Math.max(1, Math.round(row.image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(row.image.naturalHeight * scale));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(row.image, 0, 0, canvas.width, canvas.height);
        ctx.getImageData(0, 0, 1, 1);
        if (!this.#valid(row) || typeof this.#classify !== "function") throw Error("MODEL_UNAVAILABLE");
        return this.#classify(canvas, { signal: controller.signal, profile: this.#profile, image: row.image });
      })();
      task.then(() => {
        this.#pendingModelTasks--;
      }, () => {
        this.#pendingModelTasks--;
      });
      let timer;
      try {
        return await Promise.race([task, new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(Error("CLASSIFICATION_TIMEOUT"));
            controller.abort();
          }, this.#timeout);
        })]);
      } finally {
        clearTimeout(timer);
      }
    }
    async #analyzeRow(row) {
      row.status = "ANALYZING";
      try {
        const result = await this.#analyze(row);
        if (!["SAFE", "SENSITIVE"].includes(result?.verdict) || result.profile_sha256 !== this.#profile.sha256) throw Error("INVALID_CLASSIFICATION");
        if (this.#valid(row)) {
          if ((this.#coverUnclassified || result.verdict === "SENSITIVE") && !this.#ensureCover(row)) throw Error("OVERLAY_UNAVAILABLE");
          row.status = result.verdict;
          delete row.error;
        }
      } catch (error) {
        if (this.#valid(row)) {
          row.status = "FAILED";
          row.error = error?.name === "SecurityError" ? "PIXEL_UNREADABLE" : /^[A-Z_]{1,80}$/.test(error?.message ?? "") ? error.message : "INFERENCE_FAILED";
        }
      }
      if (this.#valid(row)) this.#paint(row);
    }
    async #drain() {
      if (this.#busy || !this.#current()) return;
      this.#busy = true;
      const epoch = this.#epoch;
      const pending = /* @__PURE__ */ new Set();
      try {
        for (const row of this.#items.values()) {
          if (epoch !== this.#epoch || !this.#current()) break;
          let allowed = false;
          try {
            allowed = this.#canAnalyze() === true;
          } catch {
          }
          if (!allowed) break;
          if (row.status !== "PENDING" || !this.#valid(row) || this.#selectAnalysis(row.image) !== true) continue;
          const task = this.#analyzeRow(row).catch(() => {
          });
          pending.add(task);
          void task.then(() => pending.delete(task));
          if (pending.size >= this.#parallelism) await Promise.race(pending);
        }
      } finally {
        await Promise.allSettled(pending);
        this.#busy = false;
        let allowed = false;
        try {
          allowed = this.#canAnalyze() === true;
        } catch {
        }
        if (allowed && this.#current() && [...this.#items.values()].some((row) => row.status === "PENDING" && this.#valid(row) && this.#selectAnalysis(row.image) === true)) this.refresh();
      }
    }
    retry() {
      if (!this.#current()) return this.inspect();
      for (const row of this.#items.values()) if (row.status === "FAILED" && this.#valid(row)) {
        row.controller.abort();
        row.controller = new AbortController();
        row.status = "PENDING";
        delete row.error;
        row.revealed = false;
        this.#paint(row);
      }
      this.#drain();
      return this.inspect();
    }
    invalidate() {
      this.#active = false;
      this.#epoch++;
      this.#imageList = void 0;
      if (this.#refreshTimer != null) try {
        clearTimeout(this.#refreshTimer);
        this.#refreshTimer = null;
        this.#queued = false;
      } catch {
      }
      if (this.#moveFrame != null) try {
        this.#doc.defaultView.cancelAnimationFrame(this.#moveFrame);
        this.#moveFrame = null;
      } catch {
      }
      if (this.#observer) {
        this.#observerState = "UNCONFIRMED";
        try {
          this.#observer.disconnect();
          this.#observerState = "STOPPED";
        } catch {
        }
      }
      if (this.#resize) {
        this.#resizeState = "UNCONFIRMED";
        try {
          this.#resize.disconnect();
          this.#resizeState = "STOPPED";
        } catch {
        }
      }
      for (const row of this.#items.values()) try {
        row.controller.abort();
      } catch {
      }
      for (const entry of this.#listeners) if (!entry.removed) try {
        entry.target.removeEventListener(entry.type, entry.callback, entry.capture);
        entry.removed = true;
      } catch {
      }
    }
    release() {
      this.invalidate();
      for (const [image, row] of this.#items) if (this.#remove(row)) this.#items.delete(image);
      return { local_only: true, restored: this.#items.size === 0, local_termination: this.#termination(), cleanup_pending: this.#items.size > 0 || !this.#termination().locally_quiescent };
    }
    inspectImage(image) {
      const row = this.#items.get(image);
      return { status: row?.status ?? "NOT_TARGETED", failure_reason: row?.error ?? null, revealed: row?.revealed === true, stale: !!row && row.key !== this.#key(image) };
    }
    inspect() {
      const counts = {}, failure_reasons = {};
      for (const row of this.#items.values()) {
        counts[row.status] = (counts[row.status] ?? 0) + 1;
        if (row.status === "FAILED") failure_reasons[row.error ?? "CLEANUP_FAILED"] = (failure_reasons[row.error ?? "CLEANUP_FAILED"] ?? 0) + 1;
      }
      return {
        local_only: true,
        native_verified: false,
        core_connected: false,
        active: this.#active,
        profile_id: this.#profile.id,
        counts,
        failure_reasons,
        overflow_count: this.#overflow,
        local_termination: this.#termination(),
        cleanup_pending: this.#items.size > 0 || !this.#active && !this.#termination().locally_quiescent,
        status: this.#overflow || counts.FAILED ? "PARTIAL_LOCAL" : "OBSERVED_LOCAL"
      };
    }
  };

  // content/blur-profile.mjs
  var blurProfile = {
    id: "df62161f-b36f-490e-8557-6ad24a41190a",
    sha256: "165d7f82de78b0bcc608e91b47d4b6b3c1b71c9731fa953705e8161207b3eb8a",
    level: "HIGH"
  };

  // content/woman-image-description.mjs
  var koreanPerson = /(?:여성|여자|여배우)(?:들)?(?:의|이|가|이자|인)?\s*(?:얼굴|인물|초상|프로필|셀카|사진|모습|모델|배우|몸매|댄스|비키니)|(?:인물|사진|초상)\s*(?:속|의)?\s*(?:여성|여자)|^(?:여성|여자|여배우)[\s.!?]*$/u;
  var englishPerson = /\b(?:(?:portrait|photo|picture|image|selfie)\s+of\s+(?:a\s+|an\s+|the\s+)?(?:[a-z-]+\s+){0,3}(?:woman|women)|(?:woman|women)\s+(?:wearing|posing|standing|sitting|with)\b|female\s+(?:model|actor|athlete)|actress)\b|^(?:(?:a|an|the)\s+)?(?:(?:young|old|adult)\s+)?(?:woman|women)[\s.!?]*$/i;
  var sexualizedDescription = /섹시|관능적|성인\s*화보|선정적\s*(?:사진|영상|화보)|\b(?:sexy|seductive|lingerie\s+model|erotic(?:a)?)\b/iu;
  function describesWomanImage(description) {
    const text = description?.normalize("NFKC").replace(/\s+/g, " ").trim();
    return Boolean(text && (koreanPerson.test(text) || englishPerson.test(text)));
  }
  function describesRestrictedImage(description) {
    return describesWomanImage(description) || sexualizedDescription.test(description?.normalize("NFKC") ?? "");
  }
  var educationalSearch = /성교육|성병|피임|보건|의학|건강|예방|\b(?:education|health|medical|contraception)\b/iu;
  function isSensitiveGoogleImageQuery(location) {
    const { hostname, pathname, search } = location;
    if (pathname !== "/search" || !/^www\.google\.(?:com|co\.kr)$/.test(hostname)) return false;
    const query = new URLSearchParams(search).get("q")?.normalize("NFKC").trim() ?? "";
    if (educationalSearch.test(query)) return false;
    return /섹스|성인\s*화보|섹시\s*(?:한\s*)?(?:여자|여성|모델|사진|이미지|화보)|\b(?:porn(?:ography)?|erotic(?:a)?|sexy\s+(?:woman|women|model|photos?))\b/iu.test(query);
  }
  function shouldMaskGoogleSearchThumbnail(image) {
    const card = image.closest("[data-img-wrapper]")?.closest("[data-snc]") || image.closest("[data-preview-id][data-sv-cpt]");
    if (!card) return false;
    return !educationalSearch.test([image.alt, image.title, card.textContent].join(" ").normalize("NFKC"));
  }
  function googleImageCardDescribesRestrictedImage(image) {
    const { hostname, pathname, search } = image.ownerDocument.location;
    if (pathname !== "/search" || !/^www\.google\.(?:com|co\.kr)$/.test(hostname)) return false;
    const wrapper = image.closest("[data-img-wrapper]");
    const card = wrapper?.closest("[data-snc]");
    if (!card) return false;
    for (const link of card.querySelectorAll(":scope > [data-snf] a")) {
      if (wrapper.contains(link) || link.contains(wrapper)) continue;
      const title = (link.querySelector("[data-snf]")?.textContent ?? link.textContent)?.trim();
      if (!title) continue;
      if (describesRestrictedImage(link.textContent)) return true;
      if (!/^\S+\.(?:jpe?g|png|webp|avif)$/iu.test(title)) return false;
      const params = new URLSearchParams(search);
      if (params.get("udm") !== "2" && params.get("tbm") !== "isch") return false;
      try {
        const url = new URL(link.href);
        if (url.protocol !== "https:" || url.hostname === hostname) return false;
        const path = decodeURIComponent(url.pathname).normalize("NFKC").replace(/[-_]+/g, " ");
        return sexualizedDescription.test(path) && /\b(?:bikini|lingerie|thong)\b|비키니|란제리|티팬티/iu.test(path);
      } catch {
        return false;
      }
    }
    return false;
  }
  function youtubeThumbnailTitle(image) {
    const { hostname } = image.ownerDocument.location;
    if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(hostname)) return "";
    const thumb = image.closest("yt-thumbnail-view-model,ytd-thumbnail");
    if (!thumb || thumb.closest("yt-collection-thumbnail-view-model")) return "";
    const card = thumb.closest("yt-lockup-view-model,ytd-rich-grid-media,ytd-video-renderer,ytd-grid-video-renderer,ytd-compact-video-renderer");
    const title = card?.querySelector("yt-lockup-metadata-view-model h3,#video-title-link,#video-title");
    return title?.getAttribute("title") || title?.textContent?.trim() || "";
  }
  function youtubeAdHeadline(image) {
    const { hostname } = image.ownerDocument.location;
    if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(hostname)) return "";
    const adImage = image.closest("ad-image-view-model");
    const card = adImage?.closest("ytd-in-feed-ad-layout-renderer");
    return card?.querySelector('span[class*="Headline"]')?.textContent?.trim() || "";
  }
  function describesRestrictedYouTubeAd(headline) {
    const text = headline.normalize("NFKC");
    return describesWomanVideo(text) || /(?:^|[^\p{L}\p{N}])팬더\s*tv(?=$|[^\p{L}\p{N}])/iu.test(text);
  }
  function describesWomanVideo(title) {
    const text = title.normalize("NFKC").replace(/\s+/g, " ").trim();
    return describesRestrictedImage(text) || /(?:여성|여자)(?:들)?(?:의)?\s*(?:유튜버|크리에이터|스트리머|출연자|아이돌|일상|하루|브이로그|출근|운동|요가|댄서|댄스|영상)|여캠|여가수|걸그룹/iu.test(text) || /(?:여성이|여자가|여성들이|여자들이)\s+|(?:혼자\s*사는|\d{2}대)\s*(?:여성|여자)(?:\s|$)/u.test(text) || /\b(?:(?:women['’]s|female)\s+(?:vlog|fitness|dance|workout|yoga|creator|streamer)|vlog\s+(?:of|by|with)\s+(?:an?\s+|the\s+)?woman)\b/iu.test(text);
  }

  // content/always-image-blur.mjs
  function installAlwaysImageBlur(document2) {
    let session = null;
    let href;
    const owner = crypto.randomUUID();
    const maskAttribute = "data-focurve-image-mask-owner";
    const maskStyle = document2.createElement("style");
    maskStyle.dataset.focurveBlurStyles = "always";
    maskStyle.textContent = `[data-focurve-ui="blur"] { display: none !important; }
 img[${maskAttribute}="${owner}"] { filter: blur(48px) !important; }`;
    for (const node of document2.querySelectorAll('[data-focurve-ui="blur"],[data-focurve-blur-styles="always"]')) node.remove();
    for (const image of document2.querySelectorAll("img[data-focurve-always-image-mask]")) image.removeAttribute("data-focurve-always-image-mask");
    for (const image of document2.querySelectorAll(`img[${maskAttribute}]`)) image.removeAttribute(maskAttribute);
    const nearViewport = (rect, margin = 0) => {
      const win = document2.defaultView;
      return rect.bottom > -margin && rect.right > 0 && rect.top < win.innerHeight + margin && rect.left < win.innerWidth;
    };
    return function setBlur(enabled) {
      if (enabled && href === document2.location.href && session?.inspect().active) {
        session.retry();
        return;
      }
      session?.release();
      session = null;
      if (!document2.documentElement) return;
      if (!maskStyle.isConnected) document2.documentElement.append(maskStyle);
      if (!enabled) return;
      href = document2.location.href;
      const sensitiveGoogleQuery = isSensitiveGoogleImageQuery(document2.location);
      const current = new BlurSession(document2, {
        profile: blurProfile,
        canApply: () => session === current,
        timeoutMs: 45e3,
        maxTargets: 512,
        coverUnclassified: false,
        imageOnly: true,
        parallelism: 2,
        scanDelayMs: 50,
        canAnalyze: () => document2.visibilityState !== "hidden",
        layerOwner: owner,
        maskImage: (image, on) => {
          if (on) image.setAttribute(maskAttribute, owner);
          else if (image.getAttribute(maskAttribute) === owner) image.removeAttribute(maskAttribute);
        },
        selectAnalysis: (image) => nearViewport(image.getBoundingClientRect()),
        hasSensitiveDescription: (image) => sensitiveGoogleQuery && shouldMaskGoogleSearchThumbnail(image) || [image.alt, image.title, image.getAttribute("aria-label")].some(describesRestrictedImage) || googleImageCardDescribesRestrictedImage(image) || describesWomanVideo(youtubeThumbnailTitle(image)) || describesRestrictedYouTubeAd(youtubeAdHeadline(image)),
        selectImage: (image) => {
          const rect = image.getBoundingClientRect();
          return Boolean(image.currentSrc || image.getAttribute("src") || image.getAttribute("srcset")) && rect.width >= 64 && rect.height >= 64 && nearViewport(rect, document2.defaultView.innerHeight);
        },
        async classifyImage(image, { signal }) {
          let pixels;
          const source = new URL(image.currentSrc, document2.baseURI);
          const canReadPixels = source.protocol === "data:" || source.origin === document2.location.origin || image.crossOrigin !== null;
          if (canReadPixels) try {
            const canvas = document2.createElement("canvas");
            canvas.width = canvas.height = 224;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(image, 0, 0, 224, 224);
            const bytes = context.getImageData(0, 0, 224, 224).data;
            if (typeof Uint8Array.prototype.toBase64 === "function")
              pixels = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).toBase64();
            else {
              const sections = [];
              for (let start = 0; start < bytes.length; start += 8192)
                sections.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
              pixels = btoa(sections.join(""));
            }
          } catch (error) {
            if (error.name !== "SecurityError") throw error;
          }
          for (let attempt = 0; attempt < 2; attempt++) {
            if (signal.aborted) throw Error("STALE_IMAGE");
            const result = await chrome.runtime.sendMessage({ type: "FOCURVE_CLASSIFY_IMAGE", pixels, url: image.currentSrc });
            if (result?.verdict) return result;
            if (result?.retryable !== true) break;
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
          throw Error("IMAGE_CLASSIFICATION_UNAVAILABLE");
        }
      });
      session = current;
      current.start();
    };
  }

  // <stdin>
  if (globalThis.FocurveSetImageBlur?.imageOnly !== true) {
    globalThis.FocurveSetImageBlur?.(false);
    globalThis.FocurveSetImageBlur = Object.assign(installAlwaysImageBlur(document), { imageOnly: true });
  }
})();
