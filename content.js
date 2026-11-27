(function () {
  "use strict";

  let settings = {
    enabled: true,
    maxWidth: 600,
    maxHeight: 0,
    keepAspect: true,
    convertPaste: false,
  };

  chrome.storage.sync.get(settings, (stored) => {
    settings = stored;
  });

  chrome.storage.onChanged.addListener((changes) => {
    for (const key in changes) {
      settings[key] = changes[key].newValue;
    }
  });

  function calcSize(origW, origH) {
    const maxW = settings.maxWidth;
    const maxH = settings.maxHeight;

    if (!origW) {
      return { width: maxW, height: null };
    }

    const widthOk = origW <= maxW;
    const heightOk = !maxH || origH <= maxH || !origH;
    if (widthOk && heightOk) {
      return null;
    }

    if (settings.keepAspect && origH) {
      let scale = 1;
      if (origW > maxW) scale = Math.min(scale, maxW / origW);
      if (maxH && origH > maxH) scale = Math.min(scale, maxH / origH);
      return {
        width: Math.round(origW * scale),
        height: Math.round(origH * scale),
      };
    } else {
      const newW = Math.min(origW, maxW);
      let newH = null;
      if (maxH && origH) {
        newH = Math.min(origH, maxH);
      }
      return { width: newW, height: newH };
    }
  }

  const UPLOADING_RE = /!\[[^\]]*\]\(\s*\)/;

  const MD_IMG_RE = /!\[([^\]]*)\]\((https:\/\/github\.com\/user-attachments\/assets\/[^)]+)\)/g;

  const HTML_IMG_RE =
    /<img\s+width="(\d+)"\s+height="(\d+)"\s+alt="([^"]*)"\s+src="(https:\/\/github\.com\/user-attachments\/assets\/[^"]+)"\s*\/>/g;

  function processTextarea(textarea) {
    if (!settings.enabled) return;

    const original = textarea.value;

    if (UPLOADING_RE.test(original)) return;

    let replaced = original;

    replaced = replaced.replace(
      HTML_IMG_RE,
      (match, wStr, hStr, alt, src) => {
        const origW = parseInt(wStr, 10);
        const origH = parseInt(hStr, 10);
        const sized = calcSize(origW, origH);
        if (!sized) return match;

        const h = sized.height !== null ? sized.height : origH;
        return `<img width="${sized.width}" height="${h}" alt="${alt}" src="${src}" />`;
      }
    );

    replaced = replaced.replace(MD_IMG_RE, (match, alt, src) => {
      if (!settings.maxWidth) return match;
      return `<img width="${settings.maxWidth}" alt="${alt}" src="${src}" />`;
    });

    if (replaced !== original) {
      const selStart = textarea.selectionStart;
      const selEnd = textarea.selectionEnd;
      const diff = replaced.length - original.length;

      textarea.value = replaced;

      const newStart = Math.max(0, selStart + diff);
      const newEnd = Math.max(0, selEnd + diff);
      textarea.setSelectionRange(newStart, newEnd);

      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function attachListener(textarea) {
    if (textarea.dataset.girAttached) return;
    textarea.dataset.girAttached = "1";

    let prevValue = textarea.value;
    let pendingPaste = false;

    textarea.addEventListener("input", () => {
      const current = textarea.value;

      const wasUploading = UPLOADING_RE.test(prevValue);
      const isUploading = UPLOADING_RE.test(current);

      prevValue = current;

      if (wasUploading && !isUploading) {
        pendingPaste = false;
        processTextarea(textarea);
        return;
      }

      if (isUploading) {
        pendingPaste = false;
        return;
      }

      if (pendingPaste) {
        pendingPaste = false;
        if (settings.enabled && settings.convertPaste) {
          processTextarea(textarea);
        }
        return;
      }

      scheduleProcess(textarea);
    });

    textarea.addEventListener("paste", (e) => {
      pendingPaste = true;

      if (!settings.enabled || !settings.convertPaste) return;

      const text = e.clipboardData.getData("text/plain");
      if (!HTML_IMG_RE.test(text) && !MD_IMG_RE.test(text)) return;
      HTML_IMG_RE.lastIndex = 0;
      MD_IMG_RE.lastIndex = 0;

      e.preventDefault();
      pendingPaste = false;

      const converted = convertText(text);
      insertAtCursor(textarea, converted);
      prevValue = textarea.value;
    });
  }

  function convertText(text) {
    let result = text;

    result = result.replace(
      HTML_IMG_RE,
      (match, wStr, hStr, alt, src) => {
        const origW = parseInt(wStr, 10);
        const origH = parseInt(hStr, 10);
        const sized = calcSize(origW, origH);
        if (!sized) return match;
        const h = sized.height !== null ? sized.height : origH;
        return `<img width="${sized.width}" height="${h}" alt="${alt}" src="${src}" />`;
      }
    );

    result = result.replace(MD_IMG_RE, (match, alt, src) => {
      if (!settings.maxWidth) return match;
      return `<img width="${settings.maxWidth}" alt="${alt}" src="${src}" />`;
    });

    return result;
  }

  function insertAtCursor(textarea, text) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);

    textarea.value = before + text + after;
    const pos = start + text.length;
    textarea.setSelectionRange(pos, pos);

    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const debounceTimers = new Map();

  function scheduleProcess(textarea) {
    if (debounceTimers.has(textarea)) {
      clearTimeout(debounceTimers.get(textarea));
    }
    const id = setTimeout(() => {
      debounceTimers.delete(textarea);
      processTextarea(textarea);
    }, 300);
    debounceTimers.set(textarea, id);
  }

  function attachToAll() {
    const selectors = [
      "textarea.js-comment-field",
      "textarea[name='comment[body]']",
      "textarea[aria-label]",
      "textarea.comment-form-textarea",
    ];
    document
      .querySelectorAll(selectors.join(","))
      .forEach(attachListener);
  }

  attachToAll();

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.tagName === "TEXTAREA") {
          attachListener( (node));
        } else {
          node.querySelectorAll &&
            node
              .querySelectorAll("textarea")
              .forEach(attachListener);
        }
      }
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
})();
