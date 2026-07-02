import { Editor, Node, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

const editorElement = document.querySelector("#editor");
const bodyJsonInput = document.querySelector("#bodyJson");
const fallbackTextarea = document.querySelector(".legacy-fallback");
const saveState = document.querySelector("[data-save-state]");
const form = document.querySelector(".editor-workspace");
const toolbarButtons = Array.from(document.querySelectorAll("[data-command]"));
const uploadButtons = Array.from(document.querySelectorAll("[data-upload]"));

/** 保留服务端发放的块级锚点 ID，评论定位依赖它。 */
const BlockId = Extension.create({
  name: "blockIdKeeper",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading", "bulletList", "orderedList", "blockquote", "codeBlock", "image", "audio", "video"],
        attributes: {
          blockId: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-block-id"),
            renderHTML: (attributes) => (attributes.blockId ? { "data-block-id": attributes.blockId } : {})
          }
        }
      }
    ];
  }
});

const ImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" }
    };
  },
  parseHTML() {
    return [{ tag: "img[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["img", { ...HTMLAttributes, class: "editor-media-image" }];
  }
});

const AudioNode = Node.create({
  name: "audio",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null } };
  },
  parseHTML() {
    return [{ tag: "audio[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["audio", { ...HTMLAttributes, controls: "controls", preload: "metadata", class: "editor-media-audio" }];
  }
});

const VideoNode = Node.create({
  name: "video",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null } };
  },
  parseHTML() {
    return [{ tag: "video[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["video", { ...HTMLAttributes, controls: "controls", preload: "metadata", playsinline: "true", class: "editor-media-video" }];
  }
});

function readInitialContent() {
  try {
    return JSON.parse(bodyJsonInput?.value || "");
  } catch {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
}

function setSaveState(text) {
  if (saveState) saveState.textContent = text;
}

function updateHiddenFields(editor) {
  const json = editor.getJSON();
  if (bodyJsonInput) bodyJsonInput.value = JSON.stringify(json);
  if (fallbackTextarea) fallbackTextarea.value = editor.getText({ blockSeparator: "\n" });
}

function runCommand(editor, button) {
  const command = button.dataset.command;
  const level = Number(button.dataset.level);
  const chain = editor.chain().focus();

  if (command === "paragraph") chain.setParagraph().run();
  if (command === "heading") chain.toggleHeading({ level }).run();
  if (command === "bulletList") chain.toggleBulletList().run();
  if (command === "orderedList") chain.toggleOrderedList().run();
  if (command === "blockquote") chain.toggleBlockquote().run();
  if (command === "codeBlock") chain.toggleCodeBlock().run();
  if (command === "bold") chain.toggleBold().run();
  if (command === "italic") chain.toggleItalic().run();
  if (command === "undo") editor.chain().focus().undo().run();
  if (command === "redo") editor.chain().focus().redo().run();
}

function refreshToolbar(editor) {
  toolbarButtons.forEach((button) => {
    const command = button.dataset.command;
    const level = Number(button.dataset.level);
    const active =
      (command === "paragraph" && editor.isActive("paragraph")) ||
      (command === "heading" && editor.isActive("heading", { level })) ||
      (command === "bulletList" && editor.isActive("bulletList")) ||
      (command === "orderedList" && editor.isActive("orderedList")) ||
      (command === "blockquote" && editor.isActive("blockquote")) ||
      (command === "codeBlock" && editor.isActive("codeBlock")) ||
      (command === "bold" && editor.isActive("bold")) ||
      (command === "italic" && editor.isActive("italic"));
    button.classList.toggle("active", Boolean(active));
  });
}

async function uploadFile(file) {
  const response = await fetch(`/admin/uploads?filename=${encodeURIComponent(file.name)}`, {
    method: "POST",
    body: file
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "上传失败");
  return data;
}

function insertMedia(editor, kind, url, filename) {
  if (kind === "image") {
    editor.chain().focus().insertContent({ type: "image", attrs: { src: url, alt: filename } }).run();
  } else {
    editor.chain().focus().insertContent({ type: kind, attrs: { src: url } }).run();
  }
}

if (editorElement && bodyJsonInput) {
  const editor = new Editor({
    element: editorElement,
    extensions: [StarterKit, BlockId, ImageNode, AudioNode, VideoNode],
    content: readInitialContent(),
    editorProps: {
      attributes: {
        class: "editor-prose"
      }
    },
    onCreate({ editor }) {
      updateHiddenFields(editor);
      refreshToolbar(editor);
    },
    onUpdate({ editor }) {
      updateHiddenFields(editor);
      refreshToolbar(editor);
      setSaveState("未保存");
    },
    onSelectionUpdate({ editor }) {
      refreshToolbar(editor);
    }
  });

  toolbarButtons.forEach((button) => {
    button.addEventListener("click", () => runCommand(editor, button));
  });

  uploadButtons.forEach((button) => {
    const kind = button.dataset.upload;
    const input = document.querySelector(`[data-upload-input="${kind}"]`);
    if (!input) return;
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.value = "";
      if (!file) return;
      const original = button.textContent;
      button.textContent = "上传中…";
      button.disabled = true;
      try {
        const data = await uploadFile(file);
        insertMedia(editor, data.kind, data.url, file.name);
      } catch (error) {
        alert(error.message || "上传失败，请重试");
      } finally {
        button.textContent = original;
        button.disabled = false;
      }
    });
  });

  form?.addEventListener("submit", () => {
    updateHiddenFields(editor);
    setSaveState("保存中");
  });

  document.querySelectorAll(".doc-title-input, .doc-summary-input, .settings-rail input, .settings-rail select").forEach((field) => {
    field.addEventListener("input", () => setSaveState("未保存"));
    field.addEventListener("change", () => setSaveState("未保存"));
  });

  if (saveState && saveState.textContent !== "已保存") {
    setSaveState("已加载");
  }
}
