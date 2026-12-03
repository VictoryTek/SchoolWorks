/**
 * To-Do Routes — the personal dashboard to-do list.
 *
 * authenticate + requireTodoAccess on everything: for now only the site admin and Tech
 * Assistants may use it (see hasTodoAccess). Within that, every item is private to its
 * owner (the controller takes the user id from the token only). CSRF is checked on every
 * write.
 *
 * Mounted before inventoryAuditRoutes/roomCheckoutRoutes in app.ts: those routers apply a
 * module gate at the bare /api prefix, which would otherwise catch any later /api/* mount.
 */

import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { validateCsrfToken } from '../middleware/csrf';
import { requireTodoAccess } from '../utils/groupAuth';
import * as todoController from '../controllers/todo.controller';

const router = Router();

router.use(authenticate);
router.use(requireTodoAccess());

router.get('/', todoController.list);
router.get('/summary', todoController.summary);
router.post('/', validateCsrfToken, todoController.create);

// Registered before /:id so "completed" is never matched as an id.
router.delete('/completed', validateCsrfToken, todoController.clearCompleted);

router.patch('/:id', validateCsrfToken, todoController.update);
router.delete('/:id', validateCsrfToken, todoController.remove);

export default router;
