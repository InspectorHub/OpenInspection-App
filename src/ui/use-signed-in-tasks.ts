import { useEffect, useRef, useState } from 'react';

export type EditingMemory = { current: string | null } | undefined;

/**
 * Task-surface state of the signed-in shell: the open editor, export, import
 * and guided move, plus the push-tap refs that mirror those surfaces. Separate
 * from navigation (`useSignedInNavigation`) and session badges
 * (`useSignedInSession`) because a task surface owns its own lifecycle and
 * defers incoming taps while it is open.
 */
export function useSignedInTasks(editingMemory: EditingMemory) {
  // The inspection open in the editor, or null for the work list. It starts from the caller's memory: a lock
  // unmounts this screen, and unlocking reopens the job the inspector was in.
  const [editing, setEditing] = useState<string | null>(() => editingMemory?.current ?? null);
  // The caller's memory is kept in step with the editor, so a lock that unmounts this screen leaves the open job behind for the next mount.
  const ownEditingMemory = useRef<string | null>(null);
  const memory = editingMemory ?? ownEditingMemory;
  useEffect(() => {
    memory.current = editing;
  }, [editing, memory]);

  const taskSurfaceOpen = useRef(editingMemory?.current != null);
  const editingNow = useRef<string | null>(editingMemory?.current ?? null);

  // What the open export covers: everything (an empty object) or the listed inspections (a quarantined row's own export).
  const [exporting, setExporting] = useState<{ only?: readonly string[] } | null>(null);
  const [exportsClosed, setExportsClosed] = useState(0);
  const closeExport = (): void => {
    setExporting(null);
    setExportsClosed((n) => n + 1);
  };
  // The import of an offline package is open (it replaces Settings, which is where it was started).
  const [importing, setImporting] = useState(false);
  // Which direction the guided move flow was opened in. It is set when leaving
  // Settings and read only by the move view.
  const [moveMode, setMoveMode] = useState<'leave' | 'arrive'>('leave');

  return {
    editing,
    setEditing,
    taskSurfaceOpen,
    editingNow,
    exporting,
    setExporting,
    exportsClosed,
    closeExport,
    importing,
    setImporting,
    moveMode,
    setMoveMode,
  };
}
