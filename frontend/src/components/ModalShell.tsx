import { motion } from 'motion/react';
import type { ReactNode } from 'react';

// `onClick` opsional -- tap di latar belakang (backdrop) menutup modal.
// Default tidak diisi (undefined) supaya pemakai lama (seluruh modal
// lain di app, sengaja TANPA tap-backdrop-to-close) tidak berubah
// perilakunya sama sekali -- cuma dipakai ImagePreviewModal (lightbox).
export function ModalBackdrop({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      onClick={onClick}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
    >
      {children}
    </motion.div>
  );
}

export function ModalPanel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
