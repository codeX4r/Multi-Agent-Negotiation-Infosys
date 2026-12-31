'use client';

import { useLayoutEffect, useRef, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useUIStore } from '@/stores/ui-store';

export interface ModalProps {
  children?: ReactNode;
  onClose?: () => void;
  closable?: boolean;
  className?: string;
  level?: 'default' | 'l2';
}

export function Modal({ children, onClose, closable = true, className = '', level = 'default' }: ModalProps) {
  const modal = useUIStore(state => state.modal);
  const closeModal = useUIStore(state => state.closeModal);
  const isClosable = modal?.closable ?? closable;

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && isClosable) {
      closeModal();
      onClose?.();
    }
  };

  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    const heading = dialog.querySelector('h1, h2, h3');
    if (heading?.textContent) dialog.setAttribute('aria-label', heading.textContent);
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [modal?.isOpen]);

  if (!modal?.isOpen) return null;

  const modalContent = (
    <dialog ref={dialogRef} aria-label="Negotiation dialog" className="overlay show" onClick={handleOverlayClick}
      onCancel={(event) => {
        event.preventDefault();
        if (isClosable) {
          closeModal();
          onClose?.();
        }
      }}>
      <div className={`modal ${level === 'l2' ? 'l2' : ''} ${className}`}>
        {children ?? modal?.content}
      </div>
    </dialog>
  );

  return createPortal(modalContent, document.body);
}

export function useModal() {
  const openModal = useUIStore(state => state.openModal);
  const closeModal = useUIStore(state => state.closeModal);

  return {
    open: (content: ReactNode, closable?: boolean) => openModal(content, closable),
    close: closeModal,
  };
}
