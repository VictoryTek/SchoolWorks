/**
 * To-Do service — API client for the personal dashboard to-do list.
 *
 * Base path: /api/todos (Tech Assistants and the site admin only; the backend enforces it).
 * Authentication: HttpOnly JWT cookie; CSRF is added automatically by api.ts for writes.
 */

import { api } from './api';
import type {
  CreateTodoInput,
  UpdateTodoInput,
  TodoItemDto,
  TodoSummaryDto,
  TodoView,
} from '@mgspe/shared-types';

const BASE = '/todos';

const todoService = {
  getAll: async (view: TodoView): Promise<TodoItemDto[]> => {
    const res = await api.get<TodoItemDto[]>(BASE, { params: { view } });
    return res.data;
  },

  getSummary: async (): Promise<TodoSummaryDto> => {
    const res = await api.get<TodoSummaryDto>(`${BASE}/summary`);
    return res.data;
  },

  /** Creating from a record that already has an open item returns that item (HTTP 200). */
  create: async (input: CreateTodoInput): Promise<TodoItemDto> => {
    const res = await api.post<TodoItemDto>(BASE, input);
    return res.data;
  },

  update: async (id: string, input: UpdateTodoInput): Promise<TodoItemDto> => {
    const res = await api.patch<TodoItemDto>(`${BASE}/${id}`, input);
    return res.data;
  },

  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  clearCompleted: async (): Promise<{ deleted: number }> => {
    const res = await api.delete<{ deleted: number }>(`${BASE}/completed`);
    return res.data;
  },
};

export default todoService;
