const express = require("express");
const router = express.Router();
const controller = require("../controllers/movieController");
const verifyUser = require("../middleware/auth");

router.get("/", controller.getAllMovies);
router.get("/:id", controller.getMovieById);
router.post("/", verifyUser, controller.createMovie);
router.put("/:id", verifyUser, controller.updateMovie);
router.patch("/:id", verifyUser, controller.updateMovie);
router.delete("/:id", verifyUser, controller.deleteMovie);

module.exports = router;
