import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import { Details, DetailsContent, DetailsSummary } from './DetailsExtension';
import { SLASH_COMMANDS, SlashMenu, type SlashCommandItem } from './SlashMenu';
import { markdownToTiptap, tiptapToMarkdown } from '../storage/markdownCodec';
import { isSafeUrl } from '../utils/urlGuard';

const CodeBlockCopy = Extension.create({
  name: 'codeBlockCopy',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('codeBlockCopyView'),
        props: {
          nodeViews: {
            codeBlock(initialNode) {
              let currentNode = initialNode;
              let resetTimer: number | null = null;

              const dom = document.createElement('div');
              dom.className = 'code-block-wrap';

              const copyBtn = document.createElement('button');
              copyBtn.type = 'button';
              copyBtn.className = 'code-copy-btn';
              copyBtn.setAttribute('aria-label', 'Copy code');
              copyBtn.contentEditable = 'false';
              copyBtn.textContent = 'Copy';

              const pre = document.createElement('pre');
              const code = document.createElement('code');
              if (currentNode.attrs.language) {
                code.className = `language-${currentNode.attrs.language}`;
              }
              pre.appendChild(code);

              const handleMouseDown = (ev: MouseEvent) => {
                ev.preventDefault();
                ev.stopPropagation();
              };

              const handleCopy = (ev: MouseEvent) => {
                ev.preventDefault();
                ev.stopPropagation();
                const text = currentNode.textContent;
                const markCopied = () => {
                  copyBtn.textContent = 'Copied';
                  copyBtn.classList.add('is-copied');
                  copyBtn.setAttribute('aria-label', 'Copied');
                  if (resetTimer !== null) window.clearTimeout(resetTimer);
                  resetTimer = window.setTimeout(() => {
                    copyBtn.textContent = 'Copy';
                    copyBtn.classList.remove('is-copied');
                    copyBtn.setAttribute('aria-label', 'Copy code');
                    resetTimer = null;
                  }, 1500);
                };

                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(text).then(markCopied).catch(() => {});
                }
              };

              copyBtn.addEventListener('mousedown', handleMouseDown);
              copyBtn.addEventListener('click', handleCopy);

              dom.appendChild(copyBtn);
              dom.appendChild(pre);

              return {
                dom,
                contentDOM: code,
                update(updatedNode) {
                  if (updatedNode.type.name !== 'codeBlock') return false;
                  currentNode = updatedNode;
                  if (updatedNode.attrs.language) {
                    code.className = `language-${updatedNode.attrs.language}`;
                  } else {
                    code.removeAttribute('class');
                  }
                  return true;
                },
                stopEvent(event) {
                  const target = event.target;
                  return target instanceof globalThis.Node && copyBtn.contains(target);
                },
                ignoreMutation(mutation) {
                  const target = mutation.target;
                  if (target instanceof globalThis.Node && (target === copyBtn || copyBtn.contains(target))) {
                    return true;
                  }
                  if (mutation.type === 'attributes' && target === code) {
                    return true;
                  }
                  return false;
                },
                destroy() {
                  if (resetTimer !== null) window.clearTimeout(resetTimer);
                  copyBtn.removeEventListener('mousedown', handleMouseDown);
                  copyBtn.removeEventListener('click', handleCopy);
                },
              };
            },
          },
        },
      }),
    ];
  },
});

function countCheckedTaskItems(doc: {
  descendants: (cb: (node: { type: { name: string }; attrs: Record<string, unknown> }) => void) => void;
}): number {
  let checked = 0;
  doc.descendants((node) => {
    if (node.type.name === 'taskItem' && node.attrs.checked) checked += 1;
  });
  return checked;
}

interface PunctaEditorProps {
  noteId: string;
  markdown: string;
  externalVersion: number;
  onChange: (nextMarkdown: string) => void;
  onTaskToggle?: (delta: 1 | -1) => void;
}

interface SlashState {
  query: string;
  rangeFrom: number;
  rangeTo: number;
  position: { top: number; left: number };
}

export const PunctaEditor: React.FC<PunctaEditorProps> = ({
  noteId,
  markdown,
  externalVersion,
  onChange,
  onTaskToggle,
}) => {
  const isApplyingExternalRef = useRef(false);
  const lastEmittedRef = useRef(markdown);
  const lastNoteIdRef = useRef(noteId);
  const lastVersionRef = useRef(externalVersion);
  const prevCheckedRef = useRef<number | null>(null);
  const prevTextRef = useRef<string | null>(null);
  const blurTimerRef = useRef<number | null>(null);
  const onTaskToggleRef = useRef(onTaskToggle);
  onTaskToggleRef.current = onTaskToggle;

  const [slashState, setSlashState] = useState<SlashState | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filteredCommands = useMemo(() => {
    if (!slashState) return [];
    const q = slashState.query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (item) =>
        item.id.includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q))
    );
  }, [slashState]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        isAllowedUri: (url) => isSafeUrl(url),
        shouldAutoLink: (url) => isSafeUrl(url),
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
        },
      }),
      CodeBlockCopy,
      Placeholder.configure({
        placeholder: 'Write in Markdown… or type / for blocks',
      }),
      Details,
      DetailsSummary,
      DetailsContent,
    ],
    content: markdownToTiptap(markdown),
    editorProps: {
      attributes: {
        class: 'puncta-prose',
        spellcheck: 'true',
      },
      handleClick(_view, _pos, event) {
        if (event.button !== 0) return false;
        const target = event.target;
        if (!(target instanceof Element)) return false;
        const anchor = target.closest('a[href]');
        if (!anchor) return false;
        const href = anchor.getAttribute('href') ?? '';
        event.preventDefault();
        if (!isSafeUrl(href)) return true;
        if (href.trim().toLowerCase().startsWith('mailto:')) {
          window.location.assign(href);
        } else {
          window.open(href, '_blank', 'noopener,noreferrer');
        }
        return true;
      },
    },
    onCreate({ editor: ed }) {
      prevCheckedRef.current = countCheckedTaskItems(ed.state.doc);
      prevTextRef.current = ed.getText();
    },
    onUpdate({ editor: ed }) {
      const checked = countCheckedTaskItems(ed.state.doc);
      const currentText = ed.getText();

      if (isApplyingExternalRef.current) {
        prevCheckedRef.current = checked;
        prevTextRef.current = currentText;
        return;
      }

      // Only count genuine checkbox toggles (identical text content, checked count shifted by +/-1)
      if (
        prevCheckedRef.current !== null &&
        prevTextRef.current === currentText &&
        Math.abs(checked - prevCheckedRef.current) === 1
      ) {
        onTaskToggleRef.current?.(checked > prevCheckedRef.current ? 1 : -1);
      }
      prevCheckedRef.current = checked;
      prevTextRef.current = currentText;

      // Detect slash command at start of current paragraph: e.g. "/" or "/to"
      const { selection } = ed.state;
      const { $from, empty } = selection;
      if (empty && $from.parent.type.name === 'paragraph') {
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
        const slashMatch = /^\/([a-zA-Zа-яА-Я]*)$/.exec(textBefore);
        if (slashMatch) {
          const coords = ed.view.coordsAtPos(selection.from);
          const rangeFrom = $from.start();
          const rangeTo = selection.from;
          const top =
            coords.bottom + 210 > window.innerHeight
              ? Math.max(12, coords.top - 205)
              : coords.bottom + 8;
          setSlashState({
            query: slashMatch[1] ?? '',
            rangeFrom,
            rangeTo,
            position: {
              top,
              left: Math.max(12, Math.min(coords.left, window.innerWidth - 240)),
            },
          });
          setSelectedIndex(0);
        } else {
          setSlashState(null);
        }
      } else {
        setSlashState(null);
      }

      const nextMd = tiptapToMarkdown(ed.getJSON());
      if (nextMd !== lastEmittedRef.current) {
        lastEmittedRef.current = nextMd;
        onChange(nextMd);
      }
    },
    onBlur() {
      // Delay slightly so mousedown on slash menu triggers first
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        setSlashState(null);
      }, 120);
    },
  });

  const executeSlashCommand = useCallback(
    (item: SlashCommandItem) => {
      if (!editor || !slashState) return;
      const chain = editor
        .chain()
        .focus()
        .deleteRange({ from: slashState.rangeFrom, to: slashState.rangeTo });

      switch (item.id) {
        case 'todo':
          chain.toggleTaskList().run();
          break;
        case 'toggle':
          chain.insertDetails().run();
          break;
        case 'code':
          chain.toggleCodeBlock().run();
          break;
        case 'quote':
          chain.toggleBlockquote().run();
          break;
        case 'line':
          chain.setHorizontalRule().run();
          break;
      }
      setSlashState(null);
    },
    [editor, slashState]
  );

  // Keyboard navigation for slash popover
  useEffect(() => {
    if (!slashState || filteredCommands.length === 0) return;

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        ev.stopPropagation();
        setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        ev.stopPropagation();
        setSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        const chosen = filteredCommands[selectedIndex] ?? filteredCommands[0];
        if (chosen) executeSlashCommand(chosen);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        setSlashState(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [slashState, filteredCommands, selectedIndex, executeSlashCommand]);

  // Clean up blur timeout on unmount
  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  // Apply external updates (sheet switch, remote Chrome Sync, Daily Reset, bookmark-to-task)
  useEffect(() => {
    if (!editor) return;
    const noteChanged = lastNoteIdRef.current !== noteId;
    const versionChanged = lastVersionRef.current !== externalVersion;

    if (!noteChanged && !versionChanged) return;

    lastNoteIdRef.current = noteId;
    lastVersionRef.current = externalVersion;

    if (markdown !== lastEmittedRef.current || noteChanged) {
      isApplyingExternalRef.current = true;
      lastEmittedRef.current = markdown;
      const { from, to } = editor.state.selection;
      editor.commands.setContent(markdownToTiptap(markdown), false);
      // Keep the caret where it was, or typing on after an update from another tab lands elsewhere
      if (!noteChanged) editor.commands.setTextSelection({ from, to });
      prevCheckedRef.current = countCheckedTaskItems(editor.state.doc);
      prevTextRef.current = editor.getText();
      isApplyingExternalRef.current = false;
      setSlashState(null);
    }
  }, [editor, noteId, markdown, externalVersion]);

  return (
    <div className="editor-shell">
      <EditorContent editor={editor} />
      {slashState && (
        <SlashMenu
          items={filteredCommands}
          selectedIndex={selectedIndex}
          position={slashState.position}
          onSelect={executeSlashCommand}
          onHover={setSelectedIndex}
        />
      )}
    </div>
  );
};
