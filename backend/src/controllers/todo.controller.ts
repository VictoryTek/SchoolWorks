/**
 * To-Do controller — thin handlers.
 *
 * The user id comes ONLY from the authenticated token (req.user.id), never from the
 * request body, params or query. Express 5 makes req.query read-only, so the query is
 * parsed here rather than relying on the validation middleware to replace it.
 */

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { handleControllerError } from '../utils/errorHandler';
import {
  CreateTodoSchema,
  UpdateTodoSchema,
  ListTodosQuerySchema,
  TodoIdParamSchema,
} from '../validators/todo.validators';
import * as todoService from '../services/todo.service';

/** GET /api/todos?view=open|snoozed|done */
export const list = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { view } = ListTodosQuerySchema.parse(req.query);
    res.json(await todoService.listTodos(req.user!.id, view));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** GET /api/todos/summary */
export const summary = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await todoService.getTodoSummary(req.user!.id));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** POST /api/todos — 201 when created, 200 when it returned an existing open linked item */
export const create = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const input = CreateTodoSchema.parse(req.body);
    const { item, created } = await todoService.createTodo(req.user!.id, input);
    res.status(created ? 201 : 200).json(item);
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** PATCH /api/todos/:id */
export const update = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = TodoIdParamSchema.parse(req.params);
    const input = UpdateTodoSchema.parse(req.body);
    res.json(await todoService.updateTodo(req.user!.id, id, input));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** DELETE /api/todos/completed */
export const clearCompleted = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await todoService.clearCompleted(req.user!.id));
  } catch (error) {
    handleControllerError(error, res);
  }
};

/** DELETE /api/todos/:id */
export const remove = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = TodoIdParamSchema.parse(req.params);
    await todoService.deleteTodo(req.user!.id, id);
    res.status(204).send();
  } catch (error) {
    handleControllerError(error, res);
  }
};
