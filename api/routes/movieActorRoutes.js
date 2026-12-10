const express = require("express");
const router = express.Router();
const controller = require("../controllers/movieActorController");
const verifyUser = require("../middleware/auth");

router.get("/", controller.getAll);
router.get("/:id", controller.getById);
router.post("/", verifyUser, controller.create);
router.put("/:id", verifyUser, controller.update);
router.patch("/:id", verifyUser, controller.update);
router.delete("/:id", verifyUser, controller.remove);

module.exports = router;
