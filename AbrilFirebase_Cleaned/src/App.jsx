
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { Timestamp } from "firebase/firestore";

import { Auth } from "./components/auth";
import DatabasePanel from "./components/DatabasePanel";
import { auth } from "./configuration/config";
// All data now comes from the REST API (IM_SIA backend)
import {
  createRecordWithSequentialId,
  getAllRecords
} from "./services/apiService";

import "./App.css";

function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [activePage, setActivePage] = useState("home");

  const [movies, setMovies] = useState([]);
  const [genres, setGenres] = useState([]);
  const [directors, setDirectors] = useState([]);

  const [selectedMovie, setSelectedMovie] = useState(null);
  const [movieCast, setMovieCast] = useState([]);
  const [movieReviews, setMovieReviews] = useState([]);

  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState("");

  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewError, setReviewError] = useState("");

  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Monitor authentication
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);

      if (!user) {
        setActivePage("home");
      }
    });

    return () => unsubscribe();
  }, []);

  // Load public movie catalog
  useEffect(() => {
    const loadMovieLibrary = async () => {
      setLoading(true);
      setError("");

      try {
        const [
          movieData,
          genreData,
          directorData
        ] = await Promise.all([
          getAllRecords("movies"),
          getAllRecords("genres"),
          getAllRecords("directors")
        ]);

        setMovies(movieData);
        setGenres(genreData);
        setDirectors(directorData);

      } catch (err) {
        console.error("Movie library error:", err);
        setError(
          `Unable to load the movie library. ${err.message || "Please try again later."}`
        );
      } finally {
        setLoading(false);
      }
    };

    if (activePage === "home") {
      loadMovieLibrary();
    }
  }, [activePage]);


  // Retrieve actors and reviews for the selected movie
  useEffect(() => {
    if (!selectedMovie) {
      setMovieCast([]);
      setMovieReviews([]);
      setDetailsError("");
      return;
    }

    let isActive = true;

    const loadMovieDetails = async () => {
      setDetailsLoading(true);
      setDetailsError("");

      try {
        const [
          movieActorData,
          actorData,
          reviewData
        ] = await Promise.all([
          getAllRecords("movieActors", { movieId: selectedMovie.id }),
          getAllRecords("actors"),
          getAllRecords("reviews", { movieId: selectedMovie.id })
        ]);

        if (!isActive) return;

        const castData = movieActorData.map((assignment) => {
          const actor = actorData.find(
            (item) => item.id === assignment.actorId
          );

          return {
            id: assignment.id,
            actorId: assignment.actorId,
            characterName: assignment.characterName || "Not specified",
            actorName: actor
              ? `${actor.firstName || ""} ${actor.lastName || ""}`.trim()
              : "Actor not found"
          };
        });

        setMovieCast(castData);
        setMovieReviews(reviewData);

      } catch (err) {
        console.error("Movie details loading error:", err);

        if (isActive) {
          setDetailsError(
            `Unable to load the movie cast and reviews. ${err.message || "Please try again later."}`
          );
        }
      } finally {
        if (isActive) {
          setDetailsLoading(false);
        }
      }
    };

    loadMovieDetails();

    return () => {
      isActive = false;
    };
  }, [selectedMovie]);

  

const submitReview = async (event) => {
  event.preventDefault();

  setReviewMessage("");
  setReviewError("");

  const user = auth.currentUser;

  if (!user) {
    setReviewError("Please log in to submit a review.");
    return;
  }

  if (!selectedMovie) {
    setReviewError("No movie selected.");
    return;
  }

  if (!reviewComment.trim()) {
    setReviewError("Please enter your review.");
    return;
  }

  if (
    !Number.isFinite(Number(reviewRating)) ||
    Number(reviewRating) < 0 ||
    Number(reviewRating) > 10
  ) {
    setReviewError("Rating must be between 0 and 10.");
    return;
  }

  try {
    setReviewLoading(true);

    const reviewerName =
      user.displayName ||
      user.email ||
      "Authenticated User";

    // Create the review with the next sequential ID (review1, review2, ...).
    // The ID is used as the Firestore document ID AND stored in reviewId.
    const { id: newReviewId, record: savedReview } =
      await createRecordWithSequentialId(
        "reviews",
        "reviewId",
        {
          movieId: selectedMovie.id,
          reviewerName: reviewerName,
          rating: Number(reviewRating),
          comment: reviewComment.trim(),
          reviewDate: Timestamp.now()
        },
        user.uid
      );

    // Update the displayed reviews without another Firestore request.
    setMovieReviews((previousReviews) => [
      ...previousReviews,
      {
        id: newReviewId,
        ...savedReview
      }
    ]);

    setReviewComment("");
    setReviewRating(0);

    setReviewMessage(
      "Your review has been submitted successfully!"
    );

  } catch (err) {
    console.error("Review submission error:", err);
    console.error("Firebase error code:", err.code);
    console.error("Firebase error message:", err.message);

    setReviewError(
      `Review Error: ${err.code || "Unknown"} - ${err.message || "Please try again."}`
    );
  } finally {
    setReviewLoading(false);
  }
};



  // Resolve movie relationships
  const getGenre = (movie) => {
    const genre = genres.find(
      (item) => item.id === movie.genreId
    );

    return genre?.genreName || "Genre unavailable";
  };

  const getDirector = (movie) => {
    const director = directors.find(
      (item) => item.id === movie.directorId
    );

    if (!director) return "Director unavailable";

    return `${director.firstName || ""} ${
      director.lastName || ""
    }`.trim();
  };

  // Support both old and new movie fields
  const getReleaseYear = (movie) => {
    return movie.releaseYear ?? movie.releaseDate ?? "N/A";
  };

  const getOscarStatus = (movie) => {
    return movie.receivedOscar ?? movie.gotOscar ?? false;
  };

  // Search movies
  const filteredMovies = movies.filter((movie) => {
    const search = searchTerm.toLowerCase();

    return (
      (movie.title || "").toLowerCase().includes(search) ||
      getGenre(movie).toLowerCase().includes(search) ||
      getDirector(movie).toLowerCase().includes(search)
    );
  });

  // Return to main library
  const goHome = () => {
    setActivePage("home");
    setSelectedMovie(null);
  };

  return (
    <div className="app-container">

      {/* NAVIGATION */}
      <header className="main-header">
        <div className="header-inner">

          <button className="brand" onClick={goHome}>
            <span className="brand-icon">M</span>
            <span>Movie<span className="brand-highlight">Hub</span></span>
          </button>

          <nav className="main-navigation">
            <button
              className={activePage === "home" ? "nav-active" : ""}
              onClick={goHome}
            >
              Home
            </button>

            {currentUser && (
              <button
                className={
                  activePage === "database" ? "nav-active" : ""
                }
                onClick={() => setActivePage("database")}
              >
                Database Management
              </button>
            )}
          </nav>

          <div className="header-account">
            {currentUser ? (
              <span className="signed-in-label">
                Signed in
              </span>
            ) : (
              <span className="guest-label">
                Guest Access
              </span>
            )}
          </div>

        </div>
      </header>

      <main className="main-wrapper">

        {activePage === "home" ? (
          <>

            {/* AUTHENTICATION */}
            <section className="auth-section">
              <Auth />
            </section>

            {/* HERO */}
            <section className="hero-section">
              <div className="hero-content">
                <span className="section-eyebrow">
                  YOUR PERSONAL MOVIE COLLECTION
                </span>

                <h1>
                  Discover Your Next
                  <span> Favorite Movie.</span>
                </h1>

                <p>
                  Explore movies, discover stories, and
                  browse your favorite films in one place.
                </p>

                <button
                  className="hero-button"
                  onClick={() => {
                    document.getElementById("movie-library")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  Explore Movies →
                </button>
              </div>

              <div className="hero-decoration">
                <div className="hero-circle">
                  <span>MH</span>
                </div>
              </div>
            </section>

            {/* MOVIE LIBRARY */}
            <section className="library-section" id="movie-library">

              <div className="library-heading">
                <div>
                  <span className="section-eyebrow">
                    EXPLORE THE COLLECTION
                  </span>

                  <h2>Movie Library</h2>

                  <p>
                    {movies.length} movies in your collection
                  </p>
                </div>

                <div className="search-container">
                  <input
                    type="search"
                    placeholder="Search movies..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
              </div>

              {loading ? (
                <div className="empty-state">
                  Loading your movie collection...
                </div>
              ) : error ? (
                <div className="error-message">
                  {error}
                </div>
              ) : filteredMovies.length === 0 ? (
                <div className="empty-state">
                  No movies found.
                </div>
              ) : (

                <div className="movie-grid">

                  {filteredMovies.map((movie) => (

                    <button
                      type="button"
                      className="movie-card"
                      key={movie.id}
                      onClick={() => setSelectedMovie(movie)}
                    >

                      <div className="movie-poster">

                        {movie.posterURL ? (
                          <img
                            src={movie.posterURL}
                            alt={`${movie.title} poster`}
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                              e.currentTarget.nextElementSibling.style.display = "flex";
                            }}
                          />
                        ) : null}

                        <div
                          className="poster-fallback"
                          style={{
                            display: movie.posterURL ? "none" : "flex"
                          }}
                        >
                          <span>🎬</span>
                          <span>{movie.title}</span>
                        </div>

                        {getOscarStatus(movie) && (
                          <span className="poster-oscar">
                            ★ Oscar Winner
                          </span>
                        )}

                        <div className="poster-overlay">
                          <span>View Details →</span>
                        </div>

                      </div>

                      <div className="movie-information">

                        <div className="movie-card-meta">
                          <span>{getReleaseYear(movie)}</span>

                          {movie.rating !== undefined &&
                            movie.rating !== null && (
                              <span className="movie-rating">
                                ★ {movie.rating}/10
                              </span>
                            )}
                        </div>

                        <h3>{movie.title}</h3>

                        <p className="movie-genre">
                          {getGenre(movie)}
                        </p>

                        <p className="movie-director">
                          Director: {getDirector(movie)}
                        </p>

                        {movie.description && (
                          <p className="movie-description">
                            {movie.description}
                          </p>
                        )}

                      </div>

                    </button>

                  ))}

                </div>
              )}

            </section>

          </>
        ) : (

          /* DATABASE MANAGEMENT PAGE */
          <section className="database-page">

            <div className="database-page-header">
              <div>
                <span className="section-eyebrow">
                  ADMINISTRATION
                </span>

                <h1>Database Management</h1>

                <p>
                  Manage your movie collection and related records.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={goHome}
              >
                ← Back to Movie Library
              </button>
            </div>

            {currentUser ? (
              <DatabasePanel currentUser={currentUser} />
            ) : (
              <p className="error-message">
                Please log in to access database management.
              </p>
            )}

          </section>

        )}

      </main>

      {/* MOVIE DETAILS MODAL */}
      {selectedMovie && (
        <div
          className="modal-backdrop"
          onClick={() => setSelectedMovie(null)}
        >
          <div
            className="movie-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedMovie.title} details`}
            onClick={(e) => e.stopPropagation()}
          >

            <button
              className="modal-close"
              onClick={() => setSelectedMovie(null)}
              aria-label="Close movie details"
            >
              ×
            </button>

            <div className="modal-content">

              <div className="modal-poster">
                {selectedMovie.posterURL ? (
                  <img
                    src={selectedMovie.posterURL}
                    alt={selectedMovie.title}
                  />
                ) : (
                  <div className="poster-fallback">
                    🎬
                  </div>
                )}
              </div>

              <div className="modal-information">

                <span className="section-eyebrow">
                  MOVIE DETAILS
                </span>

                <h2>{selectedMovie.title}</h2>

                <div className="modal-meta">
                  <span>{getReleaseYear(selectedMovie)}</span>
                  <span>{getGenre(selectedMovie)}</span>

                  {selectedMovie.rating !== undefined &&
                    selectedMovie.rating !== null && (
                      <span>
                        ★ {selectedMovie.rating}/10
                      </span>
                    )}
                </div>

                <p>
                  {selectedMovie.description ||
                    "No description available."}
                </p>

                <div className="detail-list">

                  <div>
                    <strong>Director</strong>
                    <span>{getDirector(selectedMovie)}</span>
                  </div>

                  <div>
                    <strong>Duration</strong>
                    <span>
                      {selectedMovie.duration
                        ? `${selectedMovie.duration} minutes`
                        : "Not available"}
                    </span>
                  </div>

                  <div>
                    <strong>Release Year</strong>
                    <span>{getReleaseYear(selectedMovie)}</span>
                  </div>

                  <div>
                    <strong>Oscar Status</strong>
                    <span>
                      {getOscarStatus(selectedMovie)
                        ? "Oscar Winner"
                        : "No Oscar recorded"}
                    </span>
                  </div>

                </div>

<div className="movie-cast-section">

  <h3>Cast and Characters</h3>

  {detailsError && (
    <p className="error-message">
      {detailsError}
    </p>
  )}

  {detailsLoading ? (
    <p>Loading cast information...</p>
  ) : movieCast.length === 0 ? (
    <p>No cast information available.</p>
  ) : (
    <div className="cast-list">

      {movieCast.map((person) => (
        <div
          className="cast-card"
          key={person.id}
        >
          <strong>{person.actorName}</strong>

          <span>
            as {person.characterName || "Not specified"}
          </span>
        </div>
      ))}

    </div>
  )}

</div>


<div className="movie-reviews-section">

  <h3>Movie Reviews</h3>

  {reviewError && (
    <p className="error-message">
      {reviewError}
    </p>
  )}

  {reviewMessage && (
    <p className="success-message">
      {reviewMessage}
    </p>
  )}

  {auth.currentUser ? (
    <form
      className="review-form"
      onSubmit={submitReview}
    >

      <h4>Submit a Review</h4>

      <label>
        Your Rating (0–10)

        <select
          value={reviewRating}
          onChange={(e) =>
            setReviewRating(Number(e.target.value))
          }
          required
        >
          {Array.from({ length: 11 }, (_, index) => (
            <option key={index} value={index}>
              {index}/10
            </option>
          ))}
        </select>
      </label>

      <label>
        Your Review

        <textarea
          value={reviewComment}
          onChange={(e) =>
            setReviewComment(e.target.value)
          }
          placeholder="Share your thoughts about this movie..."
          rows={4}
          required
        />
      </label>

      <button
        type="submit"
        className="primary-button"
        disabled={reviewLoading}
      >
        {reviewLoading
          ? "SUBMITTING..."
          : "SUBMIT REVIEW"}
      </button>

    </form>
  ) : (
    <p className="guest-review-message">
      Please log in to submit a review.
    </p>
  )}

  <div className="review-list">

    <h4>What People Are Saying</h4>

    {detailsLoading ? (
      <p>Loading reviews...</p>
    ) : movieReviews.length === 0 ? (
      <p>No reviews available for this movie yet.</p>
    ) : (
      movieReviews.map((review) => (
        <article
          className="review-card"
          key={review.id}
        >

          <div className="review-card-header">

            <strong>
              {review.reviewerName || "Anonymous"}
            </strong>

            <span className="review-rating">
              ★ {review.rating}/10
            </span>

          </div>

          <p>{review.comment}</p>

          <small>
            {review.reviewDate?.toDate
              ? review.reviewDate.toDate().toLocaleDateString()
              : "Date unavailable"}
          </small>

        </article>
      ))
    )}

  </div>

</div>


              </div>

            </div>

          </div>
        </div>
      )}

      <footer className="main-footer">
        <p>© {new Date().getFullYear()} Movie Hub. All rights reserved.</p>
      </footer>

    </div>
  );
}

export default App;
