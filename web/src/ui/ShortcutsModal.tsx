import React from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';
import { Kbd } from './Badge';
import { Modal } from './Overlay';

interface Props {
  open: boolean;
  onClose: () => void;
  prepAvailable?: boolean;
}

const GROUPS: { title: string; items: { label: string; keys: string[] }[] }[] = [
  {
    title: 'Navigation',
    items: [
      { label: 'Go to Today', keys: ['G', 'T'] },
      { label: 'Go to Pipeline', keys: ['G', 'P'] },
      { label: 'Go to Table', keys: ['G', 'B'] },
      { label: 'Go to Insights', keys: ['G', 'I'] },
      { label: 'Go to Resume Studio', keys: ['G', 'R'] },
      { label: 'Go to Mock Interview', keys: ['G', 'M'] },
      { label: 'Go to Soft Skills', keys: ['G', 'S'] },
    ],
  },
  {
    title: 'Actions',
    items: [
      { label: 'Open Command Palette', keys: ['⌘', 'K'] },
      { label: 'Focus drive search', keys: ['/'] },
      { label: 'Add new drive', keys: ['N'] },
      { label: 'Keyboard shortcuts', keys: ['?'] },
      { label: 'Close modal or drawer', keys: ['Esc'] },
    ],
  },
  {
    title: 'Pipeline & Editors',
    items: [
      { label: 'Move focused card stage', keys: ['⌘', '← / →'] },
      { label: 'Save resume or profile', keys: ['⌘', 'S'] },
      { label: 'Save personal notes', keys: ['⌘', '↵'] },
    ],
  },
  {
    title: 'Voice & Practice',
    items: [
      { label: 'Mute / unmute microphone', keys: ['M'] },
      { label: 'Hold for Push-to-Talk', keys: ['Space'] },
    ],
  },
  {
    title: 'Prep Hub (when prep.db is loaded)',
    items: [
      { label: 'Go to OA & MCQs', keys: ['G', 'Q'] },
      { label: 'Go to Coding & SQL', keys: ['G', 'C'] },
      { label: 'Go to Courses', keys: ['G', 'L'] },
      { label: 'Go to Company Prep', keys: ['G', 'O'] },
      { label: 'Select MCQ option', keys: ['1–9'] },
      { label: 'Mark MCQ for review', keys: ['M'] },
      { label: 'Run coding tests', keys: ['⌘', '↵'] },
      { label: 'Previous / Next lesson', keys: ['[ / ]'] },
    ],
  },
];

export const ShortcutsModal: React.FC<Props> = ({ open, onClose, prepAvailable }) => {
  const visibleGroups = prepAvailable ? GROUPS : GROUPS.filter((g) => !g.title.startsWith('Prep Hub'));
  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel="Keyboard shortcuts"
      zClass="z-palette"
      panelClassName="w-full max-w-[460px] rounded-sheet border border-hair-strong bg-panel shadow-2xl overflow-hidden"
    >
      <div className="flex h-12 items-center justify-between border-b border-hair px-4">
        <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Keyboard shortcuts</h2>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="Close shortcuts" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="max-h-[70vh] overflow-y-auto p-4 space-y-5">
        {visibleGroups.map((group) => (
          <div key={group.title} className="space-y-2">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-4">
              {group.title}
            </div>
            <div className="divide-y divide-hair rounded-card border border-hair bg-card">
              {group.items.map((item) => (
                <div key={item.label} className="flex items-center justify-between px-3 py-2 text-[12px]">
                  <span className="text-ink-2">{item.label}</span>
                  <div className="flex items-center gap-1">
                    {item.keys.map((k, idx) => (
                      <React.Fragment key={`${item.label}-${idx}`}>
                        {idx > 0 && <span className="text-[10px] text-ink-4">+</span>}
                        <Kbd>{k}</Kbd>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
};
