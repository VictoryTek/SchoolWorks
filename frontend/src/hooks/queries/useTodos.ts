/**
 * TanStack Query v5 hooks for the personal To-Do list.
 *
 * Both hooks stay idle unless the signed-in user may use the To-Do list
 * (`canUseTodo`, decided by the backend), so nobody else ever calls /api/todos.
 * The list polls every minute and refetches on focus, so a snooze that ends or a
 * due date that rolls over shows up without a reload.
 */

import { useQuery } from '@tanstack/react-query';
import todoService from '@/services/todo.service';
import { queryKeys } from '@/lib/queryKeys';
import { useAuthStore, selectCanUseTodo } from '@/store/authStore';
import type { TodoView } from '@mgspe/shared-types';

export function useTodos(view: TodoView) {
  const canUseTodo = useAuthStore(selectCanUseTodo);
  return useQuery({
    queryKey: queryKeys.todos.list(view),
    queryFn:  () => todoService.getAll(view),
    enabled:  canUseTodo,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useTodoSummary() {
  const canUseTodo = useAuthStore(selectCanUseTodo);
  return useQuery({
    queryKey: queryKeys.todos.summary(),
    queryFn:  () => todoService.getSummary(),
    enabled:  canUseTodo,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
