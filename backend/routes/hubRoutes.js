const express = require('express');
const { getAllHubs, toggleHubOperational } = require('../controllers/hubController');
const authGuard = require('../middleware/authGuard');
const authorize = require('../middleware/authorize');

const router = express.Router();

router.get('/', getAllHubs);
router.patch('/:id', authGuard, authorize('agent'), toggleHubOperational);

module.exports = router;
