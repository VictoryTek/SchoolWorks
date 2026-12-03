/**
 * TanStack Query v5 mutation hooks for the personal To-Do list.
 *
 * Updates are optimistic with rollback (ticking a checkbox or pinning should feel
 * instant): onMutate patches every cached list, onError restores the snapshots, and
 * onSettled refetches so the server's view wins.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import todoService from '@/services/todo.service';
import { queryKeys } from '@/lib/queryKeys';
import type { CreateTodoInput, UpdateTodoInput, TodoItemDto, TodoView } from '@mgspe/shared-types';

type ListSnapshot = Array<[readonly unknown[], TodoItemDto[] | undefined]>;

/** Which list an item belongs in: Done = completed; Snoozed = not completed and snoozed into the future; else Open. */
function belongsInView(view: TodoView, item: TodoItemDto, now: number): boolean {
  if (view === 'done') return !!item.completedAt;
  if (item.completedAt) return false;
  const snoozed = !!item.snoozedUntil && new Date(item.snoozedUntil).getTime() > now;
  return view === 'snoozed' ? snoozed : !snoozed;
}

export function useCreateTodo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTodoInput) => todoService.create(input),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.todos.all }); },
  });
}

/** Applies an update to an item as the list would show it (used for the optimistic patch). */
function applyPatch(item: TodoItemDto, patch: UpdateTodoInput): TodoItemDto {
  const { completed, ...fields } = patch;
  return {
    ...item,
    ...fields,
    ...(completed !== undefined && { completedAt: completed ? new Date().toISOString() : null }),
  };
}

export function useUpdateTodo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTodoInput }) => todoService.update(id, patch),

    onMutate: async ({ id, patch }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.todos.all });
      const snapshot: ListSnapshot = queryClient.getQueriesData<TodoItemDto[]>({ queryKey: queryKeys.todos.lists() });

      // Each cached list is [..., 'list', view]. Patch the item in place if it still belongs in
      // that view, drop it if not; the refetch in onSettled then puts it where it goes.
      const now = Date.now();
      for (const [key, items] of snapshot) {
        if (!items) continue;
        const view = key[key.length - 1] as TodoView;
        queryClient.setQueryData<TodoItemDto[]>(key, items.flatMap((item) => {
          if (item.id !== id) return [item];
          const next = applyPatch(item, patch);
          return belongsInView(view, next, now) ? [next] : [];
        }));
      }
      return { snapshot };
    },

    onError: (_err, _vars, context) => {
      context?.snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },

    onSettled: () => { queryClient.invalidateQueries({ queryKey: queryKeys.todos.all }); },
  });
}

export function useDeleteTodo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => todoService.remove(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.todos.all });
      const snapshot: ListSnapshot = queryClient.getQueriesData<TodoItemDto[]>({ queryKey: queryKeys.todos.lists() });
      queryClient.setQueriesData<TodoItemDto[]>({ queryKey: queryKeys.todos.lists() }, (items) =>
        items?.filter((item) => item.id !== id));
      return { snapshot };
    },
    onError: (_err, _vars, context) => {
      context?.snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },
    onSettled: () => { queryClient.invalidateQueries({ queryKey: queryKeys.todos.all }); },
  });
}

export function useClearCompletedTodos() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => todoService.clearCompleted(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.todos.all }); },
  });
}
