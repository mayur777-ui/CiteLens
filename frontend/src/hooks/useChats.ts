"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { createChat, deleteChat, getChat, listChats, updateChat } from "@/lib/api";

export const chatsKey = ["chats"];
export const chatKey = (id: string) => ["chat", id];

export function useChats() {
  return useQuery({ queryKey: chatsKey, queryFn: listChats });
}

export function useChat(id: string | null) {
  return useQuery({
    queryKey: chatKey(id ?? ""),
    queryFn: () => getChat(id!),
    enabled: Boolean(id),
  });
}

export function useCreateChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (documentIds: string[]) => createChat(documentIds),
    onSuccess: () => client.invalidateQueries({ queryKey: chatsKey }),
  });
}

export function useDeleteChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: deleteChat,
    onSuccess: () => client.invalidateQueries({ queryKey: chatsKey }),
  });
}

export function useUpdateChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { title?: string; document_ids?: string[] };
    }) => updateChat(id, patch),
    onSuccess: (_data, { id }) => {
      client.invalidateQueries({ queryKey: chatsKey });
      client.invalidateQueries({ queryKey: chatKey(id) });
    },
  });
}
