document.addEventListener("DOMContentLoaded", () => {
  const firstError = document.querySelector(".error");
  if (firstError) {
    firstError.setAttribute("tabindex", "-1");
    firstError.focus();
  }

  document.addEventListener("click", async (event) => {
    const copyButton = event.target.closest(".copy-code");
    if (!copyButton) return;
    const code = copyButton.closest(".code-card")?.querySelector("code")?.textContent || "";
    if (!code) return;
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(code);
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    const original = copyButton.textContent;
    copyButton.textContent = "已复制";
    setTimeout(() => {
      copyButton.textContent = original;
    }, 1400);
  });

  // 打开某条评论自己的回复输入框
  document.addEventListener("click", (event) => {
    const toggle = event.target.closest(".reply-toggle");
    if (!toggle) return;
    const form = toggle.closest(".comment-node")?.querySelector(":scope > .reply-form");
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector("input[name='visitorName']")?.focus();
  });

  // 展开/收起这条评论下的回复子树
  document.addEventListener("click", (event) => {
    const toggle = event.target.closest(".replies-toggle");
    if (!toggle) return;
    const node = toggle.closest(".comment-node");
    const children = node?.querySelector(":scope > .comment-children");
    if (!children) return;
    children.hidden = !children.hidden;
    const count = children.querySelectorAll(".comment-item").length;
    toggle.textContent = children.hidden ? `展开 ${count} 条回复` : "收起回复";
  });

  const article = document.querySelector("[data-commentable]");
  if (!article) return;

  const drawerApi = setupDiscussionPanel();
  setupProgressBar();
  setupToc();
  setupAnchors(article, drawerApi);
  setupSelectionComment(article);
  revealLinkedComment(drawerApi);

  function setupProgressBar() {
    const bar = document.createElement("div");
    bar.className = "read-progress";
    document.body.appendChild(bar);
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.width = `${max > 0 ? Math.min(100, (window.scrollY / max) * 100) : 0}%`;
    };
    document.addEventListener("scroll", update, { passive: true });
    update();
  }

  function setupDiscussionPanel() {
    const drawer = document.querySelector("[data-drawer]");
    const fab = document.querySelector("[data-drawer-open]");
    if (!drawer || !fab) return { open() {}, close() {} };

    const open = () => {
      drawer.hidden = false;
      document.body.classList.add("drawer-open");
    };
    const close = () => {
      drawer.hidden = true;
      document.body.classList.remove("drawer-open");
    };

    fab.addEventListener("click", open);
    document.querySelector("[data-drawer-close]")?.addEventListener("click", close);

    // 宽屏默认打开讨论面板，点 × 收起，点浮标随时再打开
    if (window.matchMedia("(min-width: 1100px)").matches) open();
    return { open, close };
  }

  function setupToc() {
    const toc = document.querySelector("[data-toc]");
    const fab = document.querySelector("[data-toc-open]");
    if (!toc || !fab) return;

    const open = () => {
      toc.hidden = false;
      document.body.classList.add("toc-open");
    };
    const close = () => {
      toc.hidden = true;
      document.body.classList.remove("toc-open");
    };

    fab.addEventListener("click", open);
    toc.querySelector("[data-toc-close]")?.addEventListener("click", close);

    const resolveTarget = (blockId) =>
      blockId === "__top"
        ? document.querySelector(".article-view > h1")
        : article.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);

    const items = Array.from(toc.querySelectorAll("[data-target-block]"));
    items.forEach((item) => {
      item.addEventListener("click", (event) => {
        event.preventDefault();
        resolveTarget(item.dataset.targetBlock)?.scrollIntoView({ behavior: "smooth", block: "start" });
        if (window.matchMedia("(max-width: 1100px)").matches) close();
      });
    });

    // 滚动时高亮当前所在章节
    const spy = () => {
      let current = items[0];
      for (const item of items) {
        const block = resolveTarget(item.dataset.targetBlock);
        if (block && block.getBoundingClientRect().top <= 96) current = item;
      }
      items.forEach((item) => item.classList.toggle("active", item === current));
    };
    document.addEventListener("scroll", spy, { passive: true });
    spy();

    // 宽屏默认展开目录，窄屏默认收起只留正文
    if (window.matchMedia("(min-width: 1100px)").matches) open();
  }

  function setupAnchors(article, drawerApi) {
    const groups = Array.from(document.querySelectorAll(".discussion-panel .anchor-group"));

    for (const group of groups) {
      const blockId = group.dataset.blockId;
      // 全文评论组挂在文章标题上，其余挂在对应段落上
      const target = blockId
        ? article.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`)
        : document.querySelector(".article-view > h1");
      if (!target) continue;
      target.classList.add("has-anchor");
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "anchor-marker";
      marker.textContent = group.querySelectorAll(".comment-item").length;
      marker.title = "查看此处的讨论";
      marker.addEventListener("click", () => {
        drawerApi.open();
        focusThread(group);
      });
      target.appendChild(marker);
    }
  }

  function focusThread(thread) {
    if (!thread) return;
    thread.scrollIntoView({ behavior: "smooth", block: "start" });
    thread.classList.add("thread-flash");
    setTimeout(() => thread.classList.remove("thread-flash"), 2400);
  }

  function setupSelectionComment(article) {
    const selectionButton = document.querySelector(".selection-comment-button");
    const popover = document.querySelector("[data-selection-popover]");
    const popoverForm = document.querySelector("[data-popover-form]");
    const popoverQuote = document.querySelector("[data-popover-quote]");
    if (!selectionButton || !popover || !popoverForm) return;

    const slug = article.dataset.slug;
    let pending = null;

    const hideButton = () => {
      selectionButton.hidden = true;
    };

    const updateSelectionButton = () => {
      if (!popover.hidden) return;
      const selection = window.getSelection();
      const text = selection?.toString().trim().replace(/\s+/g, " ");
      if (!selection || !text || !article.contains(selection.anchorNode) || !article.contains(selection.focusNode)) {
        hideButton();
        return;
      }
      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      let node = selection.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
      const block = node?.closest("[data-block-id]");
      pending = {
        text: text.slice(0, 500),
        blockId: block?.dataset.blockId || "",
        top: rect.bottom + window.scrollY + 8,
        left: rect.left + window.scrollX
      };
      selectionButton.hidden = false;
      selectionButton.style.left = `${Math.min(window.innerWidth - 130, Math.max(12, rect.left + rect.width / 2 - 48))}px`;
      selectionButton.style.top = `${Math.max(64, rect.top + window.scrollY - 42)}px`;
    };

    article.addEventListener("mouseup", () => setTimeout(updateSelectionButton, 0));
    article.addEventListener("touchend", () => setTimeout(updateSelectionButton, 50));
    article.addEventListener("keyup", () => setTimeout(updateSelectionButton, 0));
    document.addEventListener("scroll", hideButton, { passive: true });

    selectionButton.addEventListener("click", () => {
      if (!pending) return;
      hideButton();
      popoverQuote.textContent = pending.text;
      popoverForm.elements.blockId.value = pending.blockId;
      popoverForm.elements.selectedText.value = pending.text;
      popover.hidden = false;
      if (window.matchMedia("(max-width: 720px)").matches) {
        popover.classList.add("as-sheet");
        popover.style.top = "";
        popover.style.left = "";
      } else {
        popover.classList.remove("as-sheet");
        popover.style.top = `${pending.top}px`;
        popover.style.left = `${Math.min(pending.left, window.innerWidth - 360)}px`;
      }
      popoverForm.elements.visitorName.focus();
      window.getSelection()?.removeAllRanges();
    });

    const closePopover = () => {
      popover.hidden = true;
      popoverForm.reset();
    };
    document.querySelector("[data-popover-cancel]")?.addEventListener("click", closePopover);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closePopover();
    });

    popoverForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submitButton = popoverForm.querySelector("button[type='submit']");
      submitButton.disabled = true;
      submitButton.textContent = "发布中…";
      try {
        const response = await fetch(`/tutorials/${encodeURIComponent(slug)}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            visitorName: popoverForm.elements.visitorName.value,
            body: popoverForm.elements.body.value,
            blockId: popoverForm.elements.blockId.value,
            selectedText: popoverForm.elements.selectedText.value,
            website: popoverForm.elements.website.value
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "发布失败");
        window.location.assign(data.redirect || `/tutorials/${encodeURIComponent(slug)}#comments`);
      } catch (error) {
        alert(error.message || "发布失败，请重试");
        submitButton.disabled = false;
        submitButton.textContent = "发布评论";
      }
    });
  }

  // 发完评论跳回来时：打开讨论面板，逐层展开折叠的祖先，再定位到那条评论
  function revealLinkedComment(drawerApi) {
    const hash = window.location.hash.replace(/[^#a-zA-Z0-9_-]/g, "");
    if (!hash || hash === "#") return;
    const target = document.querySelector(hash);
    if (!target) return;
    drawerApi.open();
    let parent = target.parentElement;
    while (parent && !parent.classList.contains("drawer-body")) {
      if (parent.classList.contains("comment-children") && parent.hidden) {
        parent.hidden = false;
        const owner = parent.closest(".comment-node");
        const toggle = owner?.querySelector(":scope > .node-actions > .replies-toggle");
        if (toggle) toggle.textContent = "收起回复";
      }
      parent = parent.parentElement;
    }
    setTimeout(() => focusThread(target), 60);
  }
});
