import { Node, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    details: {
      insertDetails: () => ReturnType;
    };
  }
}

export const DetailsSummary = Node.create({
  name: 'detailsSummary',
  content: 'inline*',
  defining: true,
  selectable: false,

  parseHTML() {
    return [{ tag: 'summary' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'puncta-details-summary' }), 0];
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== 'detailsSummary') return false;
        // Move cursor into the detailsContent body on Enter
        const afterSummary = $from.after();
        return editor.chain().focus().setTextSelection(afterSummary + 1).run();
      },
    };
  },
});

export const DetailsContent = Node.create({
  name: 'detailsContent',
  content: 'block+',
  defining: true,
  selectable: false,

  parseHTML() {
    return [{ tag: 'div[data-details-content]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-details-content': '',
        class: 'puncta-details-content',
      }),
      0,
    ];
  },
});

export const Details = Node.create({
  name: 'details',
  group: 'block',
  content: 'detailsSummary detailsContent',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element) => element.hasAttribute('open'),
        renderHTML: (attributes) => (attributes.open ? { 'data-open': 'true' } : { 'data-open': 'false' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'details' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'puncta-details' }), 0];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'puncta-details';
      dom.dataset.open = node.attrs.open ? 'true' : 'false';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'puncta-details-toggle';
      toggleBtn.setAttribute('aria-label', 'Toggle section');
      toggleBtn.setAttribute('aria-expanded', String(Boolean(node.attrs.open)));
      toggleBtn.contentEditable = 'false';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('aria-hidden', 'true');

      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M6 4l4 4-4 4');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '1.6');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
      toggleBtn.appendChild(svg);

      const handleMouseDown = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };

      const handleClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const currentNode = editor.state.doc.nodeAt(pos);
        if (!currentNode) return;
        const nextOpen = !currentNode.attrs.open;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            open: nextOpen,
          })
        );
      };

      toggleBtn.addEventListener('mousedown', handleMouseDown);
      toggleBtn.addEventListener('click', handleClick);

      const contentDOM = document.createElement('div');
      contentDOM.className = 'puncta-details-inner';

      dom.appendChild(toggleBtn);
      dom.appendChild(contentDOM);

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type.name !== 'details') return false;
          const isOpen = Boolean(updatedNode.attrs.open);
          dom.dataset.open = isOpen ? 'true' : 'false';
          toggleBtn.setAttribute('aria-expanded', String(isOpen));
          return true;
        },
        stopEvent(event) {
          const target = event.target;
          return target instanceof globalThis.Node && toggleBtn.contains(target);
        },
        ignoreMutation(mutation) {
          const target = mutation.target;
          if (
            target instanceof globalThis.Node &&
            (target === toggleBtn || toggleBtn.contains(target))
          ) {
            return true;
          }
          if (mutation.type === 'attributes' && target === dom) {
            return true;
          }
          return false;
        },
        destroy() {
          toggleBtn.removeEventListener('mousedown', handleMouseDown);
          toggleBtn.removeEventListener('click', handleClick);
        },
      };
    };
  },

  addCommands() {
    return {
      insertDetails:
        () =>
        ({ chain }) => {
          return chain()
            .insertContent({
              type: 'details',
              attrs: { open: true },
              content: [
                {
                  type: 'detailsSummary',
                  content: [{ type: 'text', text: 'Toggle title' }],
                },
                {
                  type: 'detailsContent',
                  content: [{ type: 'paragraph' }],
                },
              ],
            })
            .run();
        },
    };
  },
});
