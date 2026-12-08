"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  deleteDocument,
  listDocuments,
  reingestDocument,
  uploadDocuments,
} from "@/lib/api";
import type { Document } from "@/lib/types";
import { useAppStore } from "@/store/useAppStore";

const KEY = ["documents"];

/** Anything not yet `ready` or `failed` is still being processed. */
const isPending = (document: Document) =>
  document.status !== "ready" && document.status !== "failed";

export function useDocuments() {
  return useQuery({
    queryKey: KEY,
    queryFn: listDocuments,
    // Poll only while something is ingesting, then fall idle.
    refetchInterval: (query) => {
      const documents = query.state.data as Document[] | undefined;
      return documents?.some(isPending) ? 1200 : false;
    },
  });
}

export function useUploadDocuments(
  onProgress?: (fraction: number) => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (files: File[]) => uploadDocuments(files, onProgress),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteDocument() {
  const client = useQueryClient();
  const { selectedDocumentIds, setSelectedDocuments } = useAppStore();

  return useMutation({
    mutationFn: deleteDocument,
    onSuccess: (_data, id) => {
      // Drop it from the selection too, or we would filter on a dead id.
      setSelectedDocuments(selectedDocumentIds.filter((current) => current !== id));
      client.invalidateQueries({ queryKey: KEY });
    },
  });
}

export function useReingestDocument() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: reingestDocument,
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}
