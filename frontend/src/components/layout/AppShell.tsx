"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";

import { ChatPane } from "@/components/chat/ChatPane";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { Sidebar } from "@/components/layout/Sidebar";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/lib/utils";

export function AppShell() {
  const { viewerOpen, sidebarOpen } = useAppStore();
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);

  // Below 1100px there is not enough room for three columns, so the viewer
  // opens as a slide-over sheet.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1100px)");
    const sync = () => setIsNarrow(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg">
      {/* ---- Library rail ---- */}
      <AnimatePresence initial={false}>
        {sidebarOpen && (
          <motion.div
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 280, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="shrink-0 overflow-hidden border-r border-border-base bg-bg-subtle"
          >
            <div className="h-full w-[280px]">
              <Sidebar
                activeChatId={activeChatId}
                onSelectChat={setActiveChatId}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ---- Reading & chat + PDF sheet ---- */}
      <div className="relative min-w-0 flex-1">
        {isNarrow ? (
          <>
            <ChatPane chatId={activeChatId} onChatCreated={setActiveChatId} />
            <AnimatePresence>
              {viewerOpen && (
                <motion.div
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-y-0 right-0 z-30 w-[min(34rem,100%)]
                    border-l border-border-base bg-surface shadow-2xl shadow-black/30"
                >
                  <PdfViewer />
                </motion.div>
              )}
            </AnimatePresence>
          </>
        ) : (
          <PanelGroup direction="horizontal" className="h-full">
            <Panel defaultSize={viewerOpen ? 54 : 100} minSize={32}>
              <ChatPane chatId={activeChatId} onChatCreated={setActiveChatId} />
            </Panel>

            {viewerOpen && (
              <>
                <PanelResizeHandle
                  className={cn(
                    "group relative w-px bg-border-base transition-colors",
                    "hover:bg-accent data-[resize-handle-state=drag]:bg-accent",
                  )}
                >
                  <div className="absolute inset-y-0 -left-1.5 -right-1.5 cursor-col-resize" />
                </PanelResizeHandle>

                <Panel defaultSize={46} minSize={26}>
                  <motion.div
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="h-full"
                  >
                    <PdfViewer />
                  </motion.div>
                </Panel>
              </>
            )}
          </PanelGroup>
        )}
      </div>
    </div>
  );
}
