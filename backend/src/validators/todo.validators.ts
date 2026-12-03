/**
 * Validation schemas for the personal To-Do list.
 *
 * The schemas live in @mgspe/shared-types (so the dialog and the API share one set of
 * rules); this file re-exports them for the routes/controller, like the purchase-order
 * validators do.
 */

export {
  CreateTodoSchema,
  UpdateTodoSchema,
  ListTodosQuerySchema,
  TodoIdParamSchema,
} from '@mgspe/shared-types';

export type { CreateTodoInput, UpdateTodoInput, ListTodosQuery } from '@mgspe/shared-types';
