import { useEffect, useRef, useState } from "react";
import { Auth } from "./components/auth";
import { auth, db } from "./configuration/config";
import {
  getDocs, getDoc, collection, deleteDoc, doc, setDoc, updateDoc,
  deleteField, writeBatch, query, where, limit, runTransaction,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import "./App.css";

/* ---------------- Firestore helpers ---------------- */
// Firestore has no foreign keys, so we check references ourselves.
const exists = async (col, id) => !!id && (await getDoc(doc(db, col, id))).exists();
// Sequential ids (1, 2, 3...) per collection, kept in the same `counters` collection the API uses.
const nextId = (name) => {
  const counterRef = doc(db, "counters", name);
  return runTransaction(db, async (t) => {
    const snap = await t.get(counterRef);
    const next = (snap.exists() ? snap.data().last : 0) + 1;
    t.set(counterRef, { last: next });
    return String(next);
  });
};
const loadAll = async (col) =>
  (await getDocs(collection(db, col))).docs.map((d) => ({ ...d.data(), id: d.id }));
const inUse = async (col, field, id, op = "==") =>
  !(await getDocs(query(collection(db, col), where(field, op, id), limit(1)))).empty;

// Movies saved by the old version of this site used capitalised field names.
// We still read them, and migrate them to the new names the next time they're edited.
const LEGACY = {
  ReleaseYear: "releaseYear",
  ReceivedOscar: "receivedOscar",
  Description: "description",
  ImageUrl: "posterURL",
};
const normalizeMovie = (m) => ({
  ...m,
  // older movies have a single genreId / directorId
  genreIds: m.genreIds ?? (m.genreId ? [m.genreId] : []),
  directorIds: m.directorIds ?? (m.directorId ? [m.directorId] : []),
  releaseYear: m.releaseYear ?? m.ReleaseYear,
  receivedOscar: m.receivedOscar ?? m.ReceivedOscar ?? false,
  description: m.description ?? m.Description ?? "",
  posterURL: m.posterURL ?? m.ImageUrl ?? "",
});

const fullName = (p) => `${p.firstName} ${p.lastName}`;
const LABELS = {
  movies: (m) => m.title,
  genres: (g) => g.genreName,
  directors: fullName,
  actors: fullName,
};

/* ---------------- Config for the 5 new collections ---------------- */
const personFields = [
  { name: "firstName", label: "First name", required: true },
  { name: "lastName", label: "Last name", required: true },
  { name: "nationality", label: "Nationality" },
  { name: "birthyear", label: "Birth year", type: "number", min: 1850, max: 2100 },
];

const RESOURCES = {
  genres: {
    label: "Genres",
    idField: "genreId",
    fields: [
      { name: "genreName", label: "Genre name", required: true },
      { name: "description", label: "Description", type: "textarea" },
    ],
    dependents: [{ col: "movies", field: "genreId" }, { col: "movies", field: "genreIds", op: "array-contains" }],
    render: (r) => ({ title: r.genreName, sub: r.description }),
  },
  directors: {
    label: "Directors",
    idField: "directorId",
    fields: personFields,
    dependents: [{ col: "movies", field: "directorId" }, { col: "movies", field: "directorIds", op: "array-contains" }],
    render: (r) => ({
      title: fullName(r),
      sub: [r.nationality, r.birthyear && `born ${r.birthyear}`].filter(Boolean).join(" • "),
    }),
  },
  actors: {
    label: "Actors",
    idField: "actorId",
    fields: personFields,
    dependents: [{ col: "movieActors", field: "actorId" }],
    render: (r) => ({
      title: fullName(r),
      sub: [r.nationality, r.birthyear && `born ${r.birthyear}`].filter(Boolean).join(" • "),
    }),
  },
  movieActors: {
    label: "Cast",
    idField: "movieActorId",
    fields: [
      { name: "movieId", label: "Movie", type: "ref", ref: "movies", required: true },
      { name: "actorId", label: "Actor", type: "ref", ref: "actors", required: true },
      { name: "characterName", label: "Character name", required: true },
    ],
    render: (r, look) => ({
      title: `${look("actors", r.actorId)} as ${r.characterName}`,
      sub: look("movies", r.movieId),
    }),
  },
  reviews: {
    label: "Reviews",
    idField: "reviewId",
    autoDate: true,
    fields: [
      { name: "movieId", label: "Movie", type: "ref", ref: "movies", required: true },
      { name: "reviewerName", label: "Your name", required: true },
      { name: "rating", label: "Rating (1-10)", type: "number", min: 1, max: 10, required: true },
      { name: "comment", label: "Comment", type: "textarea" },
    ],
    render: (r, look) => ({
      title: `${look("movies", r.movieId)} — ${r.rating}/10`,
      sub: `${r.reviewerName}${r.comment ? `: ${r.comment}` : ""}${
        r.reviewDate ? ` (${new Date(r.reviewDate).toLocaleDateString()})` : ""
      }`,
    }),
  },
};

/* ---------------- Generic add / list / edit / delete panel ---------------- */
function CrudPanel({ resource, cfg }) {
  const [rows, setRows] = useState([]);
  const [refData, setRefData] = useState({});
  const [form, setForm] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [msg, setMsg] = useState("");

  const load = async () => {
    try {
      setRows(await loadAll(resource));
      const refCols = [...new Set(cfg.fields.filter((f) => f.type === "ref").map((f) => f.ref))];
      const entries = await Promise.all(refCols.map(async (c) => [c, await loadAll(c)]));
      setRefData(Object.fromEntries(entries));
    } catch (err) {
      console.error(err);
      setMsg("Could not load data. Check your Firestore rules.");
    }
  };

  useEffect(() => {
    load();
  }, []);

  const look = (col, id) => {
    const rec = refData[col]?.find((x) => x.id === id);
    return rec ? LABELS[col](rec) : "(missing)";
  };

  const setField = (name, value) => setForm((p) => ({ ...p, [name]: value }));
  const reset = () => { setForm({}); setEditingId(null); };

  const save = async () => {
    const data = {};
    for (const f of cfg.fields) {
      let v = form[f.name];
      if (f.type === "number") v = v === "" || v === undefined || v === null ? undefined : Number(v);
      else if (typeof v === "string") v = v.trim();

      if (v === undefined || v === "") {
        if (f.required) return setMsg(`${f.label} is required.`);
        data[f.name] = f.type === "number" ? null : ""; // optional fields are still saved
        continue;
      }
      if (f.type === "number" && (Number.isNaN(v) || (f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)))
        return setMsg(`${f.label} is not valid.`);
      if (f.type === "ref" && !(await exists(f.ref, v)))
        return setMsg(`${f.label} does not exist.`);
      data[f.name] = v;
    }

    try {
      if (editingId) {
        await updateDoc(doc(db, resource, editingId), data);
      } else {
        const ref = doc(db, resource, await nextId(resource));
        await setDoc(ref, {
          [cfg.idField]: ref.id,
          ...data,
          ...(cfg.autoDate ? { reviewDate: new Date().toISOString() } : {}),
        });
      }
      setMsg(editingId ? "Updated." : "Added.");
      reset();
      load();
    } catch (err) {
      console.error(err);
      setMsg("Save failed. Check your Firestore rules.");
    }
  };

  const remove = async (row) => {
    for (const d of cfg.dependents || []) {
      if (await inUse(d.col, d.field, row.id, d.op)) return setMsg(`Cannot delete: it is still used by ${d.col}.`);
    }
    try {
      await deleteDoc(doc(db, resource, row.id));
      if (editingId === row.id) reset();
      setMsg("Deleted.");
      load();
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <>
      <section className="panel">
        <h2>{editingId ? `Edit ${cfg.label}` : `Add to ${cfg.label}`}</h2>
        <div className="crud-form">
          {cfg.fields.map((f) =>
            f.type === "ref" ? (
              <select key={f.name} value={form[f.name] || ""} onChange={(e) => setField(f.name, e.target.value)}>
                <option value="">Select {f.label.toLowerCase()}...</option>
                {(refData[f.ref] || []).map((o) => (
                  <option key={o.id} value={o.id}>{LABELS[f.ref](o)}</option>
                ))}
              </select>
            ) : f.type === "textarea" ? (
              <textarea
                key={f.name}
                className="wide"
                placeholder={f.label}
                value={form[f.name] || ""}
                onChange={(e) => setField(f.name, e.target.value)}
              />
            ) : (
              <input
                key={f.name}
                type={f.type === "number" ? "number" : "text"}
                placeholder={f.label}
                value={form[f.name] ?? ""}
                onChange={(e) => setField(f.name, e.target.value)}
              />
            )
          )}
          <div className="form-actions wide">
            <button className="submit-btn" onClick={save}>{editingId ? "Save changes" : "Add"}</button>
            {editingId && <button onClick={reset}>Cancel</button>}
          </div>
        </div>
        {msg && <p className="form-msg">{msg}</p>}
      </section>

      <section className="panel">
        <h2>{cfg.label} <span className="count">{rows.length}</span></h2>
        {rows.length === 0 ? (
          <p className="empty">Nothing here yet.</p>
        ) : (
          <div className="crud-list">
            {rows.map((row) => {
              const { title, sub } = cfg.render(row, look);
              return (
                <div className="crud-item" key={row.id}>
                  <div>
                    <strong>{title}</strong>
                    {sub && <p>{sub}</p>}
                  </div>
                  <div className="card-actions">
                    <button className="edit-btn" onClick={() => { setForm({ ...row }); setEditingId(row.id); setMsg(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>
                    <button className="delete-btn" onClick={() => remove(row)}>Delete</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

/* Tick as many as needed */
function Picker({ title, options, label, value, onChange }) {
  return (
    <fieldset className="picker">
      <legend>{title}</legend>
      {options.map((o) => (
        <label key={o.id} className="oscar-check">
          <input
            type="checkbox"
            checked={value.includes(o.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))}
          />
          {label(o)}
        </label>
      ))}
    </fieldset>
  );
}

/* Tick actors, then type each one's character name. value = { actorId: characterName } */
function CastPicker({ actors, value, onChange }) {
  const toggle = (id, on) => {
    const { [id]: _removed, ...rest } = value;
    onChange(on ? { ...value, [id]: "" } : rest);
  };
  return (
    <fieldset className="picker">
      <legend>Actors</legend>
      {actors.map((a) => (
        <div key={a.id} className="cast-row">
          <label className="oscar-check">
            <input type="checkbox" checked={a.id in value} onChange={(e) => toggle(a.id, e.target.checked)} />
            {fullName(a)}
          </label>
          {a.id in value && (
            <input placeholder="Character name..." value={value[a.id]}
              onChange={(e) => onChange({ ...value, [a.id]: e.target.value })} />
          )}
        </div>
      ))}
    </fieldset>
  );
}

/* ---------------- Main app ---------------- */
const emptyReview = { reviewerName: "", rating: "", comment: "" };
const emptyMovie = {
  title: "", releaseYear: "", posterURL: "", description: "",
  genreIds: [], directorIds: [], cast: {}, duration: "", rating: "", receivedOscar: false,
};

function App() {
  const [tab, setTab] = useState("movies");
  const [movieList, setMovieList] = useState([]);
  const [genres, setGenres] = useState([]);
  const [directors, setDirectors] = useState([]);
  const [user, setUser] = useState(null);
  const [actors, setActors] = useState([]);
  const [castList, setCastList] = useState([]);

  const [newMovie, setNewMovie] = useState(emptyMovie);
  const setNew = (key, value) => setNewMovie((p) => ({ ...p, [key]: value }));

  const [edits, setEdits] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [reviewForm, setReviewForm] = useState(emptyReview);
  const carouselRef = useRef(null);

  const handleEditChange = (id, field, value) => {
    setEdits((prev) => ({
      ...prev,
      [id]: { ...prev[id], [field]: value },
    }));
  };

  const scrollCarousel = (direction) => {
    if (!carouselRef.current) return;
    const amount = carouselRef.current.clientWidth * 0.8;
    carouselRef.current.scrollBy({ left: direction * amount, behavior: "smooth" });
  };

  const selectedMovie = movieList.find((m) => m.id === selectedId);
  const genreName = (id) => genres.find((g) => g.id === id)?.genreName;
  const directorName = (id) => {
    const d = directors.find((x) => x.id === id);
    return d ? fullName(d) : null;
  };

  const castOf = (movieId) =>
    Object.fromEntries(castList.filter((c) => c.movieId === movieId).map((c) => [c.actorId, c.characterName]));
  const missingName = (cast) => Object.values(cast).some((name) => !name.trim());

  // adds, renames and removes movieActors records so they match the ticked actors
  const saveCast = async (movieId, cast) => {
    const current = castList.filter((c) => c.movieId === movieId);
    const before = castOf(movieId);
    const batch = writeBatch(db);
    for (const c of current) {
      if (!(c.actorId in cast)) batch.delete(doc(db, "movieActors", c.id));
      else if (cast[c.actorId] !== before[c.actorId] && c.characterName === before[c.actorId])
        batch.update(doc(db, "movieActors", c.id), { characterName: cast[c.actorId].trim() });
    }
    for (const [actorId, name] of Object.entries(cast)) {
      if (actorId in before) continue;
      const id = await nextId("movieActors");
      batch.set(doc(db, "movieActors", id), { movieActorId: id, movieId, actorId, characterName: name.trim() });
    }
    await batch.commit();
  };

  const getMovieList = async () => {
    try {
      const [movies, g, d, a, c] = await Promise.all(["movies", "genres", "directors", "actors", "movieActors"].map(loadAll));
      setMovieList(movies.map(normalizeMovie));
      setGenres(g);
      setDirectors(d);
      setActors(a);
      setCastList(c);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setSelectedId(null);
      getMovieList(); // guests can browse movies too
    });
    return () => unsubscribe();
  }, []);

  // refresh genres/directors/movies whenever the Movies tab is opened
  useEffect(() => {
    if (tab === "movies") getMovieList();
  }, [tab]);

  const onSubmitMovie = async () => {
    const m = newMovie;
    if (!m.title.trim()) return alert("Please enter a movie title.");
    if (!m.releaseYear) return alert("Please enter a release year.");
    if (!m.genreIds.length || !m.directorIds.length)
      return alert("Please choose at least one genre and one director. Add them in the Genres / Directors tabs first.");
    if (m.rating !== "" && (Number(m.rating) < 0 || Number(m.rating) > 10))
      return alert("Rating must be between 0 and 10.");
    if (missingName(m.cast)) return alert("Type a character name for every ticked actor.");
    try {
      const ref = doc(db, "movies", await nextId("movies"));
      await setDoc(ref, {
        movieId: ref.id,
        title: m.title.trim(),
        description: m.description.trim(),
        releaseYear: Number(m.releaseYear),
        genreIds: m.genreIds,
        directorIds: m.directorIds,
        receivedOscar: m.receivedOscar,
        posterURL: m.posterURL.trim(),
        duration: m.duration === "" ? null : Number(m.duration),
        rating: m.rating === "" ? null : Number(m.rating),
      });
      await saveCast(ref.id, m.cast);
      setNewMovie(emptyMovie);
      getMovieList();
    } catch (err) {
      console.error(err);
    }
  };

  const deleteMovie = async (id) => {
    try {
      if ((await inUse("movieActors", "movieId", id)) || (await inUse("reviews", "movieId", id)))
        return alert("Cannot delete: this movie still has cast or reviews. Remove those first.");
      await deleteDoc(doc(db, "movies", id));
      if (selectedId === id) setSelectedId(null);
      if (detail?.movie.id === id) setDetail(null);
      getMovieList();
    } catch (err) {
      console.error(err);
    }
  };

  const updateMovie = async (id) => {
    const edit = edits[id] || {};
    const movie = movieList.find((m) => m.id === id);
    const updates = {};

    if (edit.title && edit.title.trim()) updates.title = edit.title.trim();
    if (edit.year) updates.releaseYear = Number(edit.year);
    if (edit.oscar === "yes") updates.receivedOscar = true;
    if (edit.oscar === "no") updates.receivedOscar = false;
    if (edit.imageUrl && edit.imageUrl.trim()) updates.posterURL = edit.imageUrl.trim();
    if (edit.description && edit.description.trim()) updates.description = edit.description.trim();
    for (const [list, single, name] of [["genreIds", "genreId", "genre"], ["directorIds", "directorId", "director"]]) {
      if (!edit[list]) continue;
      if (!edit[list].length) return alert(`Keep at least one ${name}.`);
      updates[list] = edit[list];
      updates[single] = deleteField();
    }
    if (edit.duration) updates.duration = Number(edit.duration);
    if (edit.rating !== undefined && edit.rating !== "") updates.rating = Number(edit.rating);

    if (Object.keys(updates).length === 0 && !edit.cast) {
      alert("Enter at least one change.");
      return;
    }
    if (updates.rating !== undefined && (updates.rating < 0 || updates.rating > 10))
      return alert("Rating must be between 0 and 10.");

    if (edit.cast && missingName(edit.cast)) return alert("Type a character name for every ticked actor.");
    try {
      // move old capitalised fields to the new names
      for (const [oldKey, newKey] of Object.entries(LEGACY)) {
        if (oldKey in movie) {
          if (!(newKey in updates)) updates[newKey] = movie[newKey];
          updates[oldKey] = deleteField();
        }
      }
      if (!movie.movieId) updates.movieId = id;
      for (const key of ["duration", "rating"]) {
        if (movie[key] === undefined && !(key in updates)) updates[key] = null;
      }

      await updateDoc(doc(db, "movies", id), updates);
      if (edit.cast) await saveCast(id, edit.cast);
      setDetail(null);

      setEdits((prev) => {
        const { [id]: _removed, ...rest } = prev;
        return rest;
      });

      setSelectedId(null);
      getMovieList();
    } catch (err) {
      console.error(err);
    }
  };

  const showDetails = async (movie) => {
    try {
      const byMovie = (col) => getDocs(query(collection(db, col), where("movieId", "==", movie.id)));
      const [castSnap, revSnap, actors] = await Promise.all([
        byMovie("movieActors"), byMovie("reviews"), loadAll("actors"),
      ]);
      const cast = castSnap.docs.map((d) => {
        const c = d.data();
        return { ...c, actor: actors.find((a) => a.id === c.actorId) };
      });
      setDetail({ movie, cast, reviews: revSnap.docs.map((d) => d.data()) });
    } catch (err) {
      console.error(err);
    }
  };

  const submitReview = async () => {
    const movie = detail.movie;
    const f = reviewForm;
    if (!f.reviewerName.trim()) return alert("Please enter your name.");
    const rating = Number(f.rating);
    if (!rating || rating < 1 || rating > 10) return alert("Rating must be between 1 and 10.");
    try {
      const id = await nextId("reviews");
      await setDoc(doc(db, "reviews", id), {
        reviewId: id,
        movieId: movie.id,
        reviewerName: f.reviewerName.trim(),
        rating,
        comment: f.comment.trim(),
        reviewDate: new Date().toISOString(),
      });
      setReviewForm(emptyReview);
      showDetails(movie);
    } catch (err) {
      console.error(err);
      alert("Could not post your review. Please try again.");
    }
  };

  const avgRating = detail && detail.reviews.length
    ? (detail.reviews.reduce((s, r) => s + r.rating, 0) / detail.reviews.length).toFixed(1)
    : null;

  const movieListSection = (
    <section className="panel">
                <h2>
                  Movie list <span className="count">{movieList.length}</span>
                </h2>

                {movieList.length === 0 ? (
                  <p className="empty">{user ? "No movies yet. Add one above." : "No movies yet."}</p>
                ) : (
                  <div className="carousel">
                    <button
                      className="carousel-btn prev"
                      onClick={() => scrollCarousel(-1)}
                      aria-label="Previous movies"
                    >
                      ‹
                    </button>

                    <div className="carousel-track" ref={carouselRef}>
                      {movieList.map((movie) => (
                        <article
                          key={movie.id}
                          className={`movie-card ${movie.receivedOscar ? "winner" : ""} ${
                            selectedId === movie.id ? "selected" : ""
                          }`}
                        >
                          {movie.posterURL && (
                            <img src={movie.posterURL} alt={movie.title} className="movie-img" />
                          )}
                          <h3>{movie.title}</h3>
                          <p className="year">
                            {[movie.releaseYear, movie.genreIds.map(genreName).filter(Boolean).join(", ")].filter(Boolean).join(" • ")}
                          </p>
                          {movie.directorIds.some(directorName) && (
                            <p className="year">Directed by {movie.directorIds.map(directorName).filter(Boolean).join(", ")}</p>
                          )}
                          {(movie.duration || movie.rating != null) && (
                            <p className="year">
                              {[movie.duration && `${movie.duration} min`, movie.rating != null && `★ ${movie.rating}`]
                                .filter(Boolean).join(" • ")}
                            </p>
                          )}
                          {movie.description && <p className="desc">{movie.description}</p>}

                          <span className={`badge ${movie.receivedOscar ? "yes" : "no"}`}>
                            {movie.receivedOscar ? "Oscar winner" : "No Oscar"}
                          </span>

                          <div className="card-actions">
                            <button onClick={() => showDetails(movie)}>Details</button>
                            {user && (
                              <>
                            <button className="edit-btn" onClick={() => setSelectedId(movie.id)}>
                              Edit
                            </button>
                            <button className="delete-btn" onClick={() => deleteMovie(movie.id)}>
                              Delete
                            </button>
                              </>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>

                    <button
                      className="carousel-btn next"
                      onClick={() => scrollCarousel(1)}
                      aria-label="Next movies"
                    >
                      ›
                    </button>
                  </div>
                )}
              </section>
  );

  const detailSection = detail && (
    <section className="panel">
                  <h2>
                    {detail.movie.title}
                    <span className="count">{avgRating ? `★ ${avgRating} from ${detail.reviews.length} review(s)` : "No reviews yet"}</span>
                  </h2>
                  <h3 className="sub-title">Cast</h3>
                  {detail.cast.length === 0 ? (
                    <p className="empty">{user ? "No cast yet. Add some in the Cast tab." : "No cast listed yet."}</p>
                  ) : (
                    <div className="crud-list">
                      {detail.cast.map((c) => (
                        <div className="crud-item" key={c.movieActorId}>
                          <div>
                            <strong>{c.actor ? fullName(c.actor) : "(missing actor)"}</strong>
                            <p>as {c.characterName}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <h3 className="sub-title">Reviews</h3>
                  {detail.reviews.length === 0 ? (
                    <p className="empty">{user ? "No reviews yet. Add one in the Reviews tab." : "No reviews yet. Be the first to leave one!"}</p>
                  ) : (
                    <div className="crud-list">
                      {detail.reviews.map((r) => (
                        <div className="crud-item" key={r.reviewId}>
                          <div>
                            <strong>{r.reviewerName} — {r.rating}/10</strong>
                            {r.comment && <p>{r.comment}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {!user && (
                    <>
                      <h3 className="sub-title">Leave a review</h3>
                      <div className="movie-form">
                        <input
                          placeholder="Your name..."
                          value={reviewForm.reviewerName}
                          onChange={(e) => setReviewForm({ ...reviewForm, reviewerName: e.target.value })}
                        />
                        <input
                          type="number"
                          min="1"
                          max="10"
                          placeholder="Rating (1-10)..."
                          value={reviewForm.rating}
                          onChange={(e) => setReviewForm({ ...reviewForm, rating: e.target.value })}
                        />
                        <textarea
                          placeholder="Your comment..."
                          value={reviewForm.comment}
                          onChange={(e) => setReviewForm({ ...reviewForm, comment: e.target.value })}
                        />
                        <button className="submit-btn" onClick={submitReview}>Post review</button>
                      </div>
                    </>
                  )}
                  <div className="form-actions">
                    <button onClick={() => setDetail(null)}>Close</button>
                  </div>
                </section>
  );

  const TABS = [["movies", "Movies"], ...Object.entries(RESOURCES).map(([k, v]) => [k, v.label])];

  return (
    <div className="app">
      <header className="app-header">
        <h1>MovieMoto</h1>
        <p>Track the films you love.</p>
      </header>

      <p className="status">
        {user ? `Signed in as ${user.email} (admin)` : "Browsing as guest — you can read movies and leave reviews."}
      </p>

      <section className="panel auth-panel">
        <Auth />
      </section>

      {!user ? (
        <>
          {movieListSection}
          {detailSection}
        </>
      ) : (
        <>
          <nav className="tabs">
            {TABS.map(([key, label]) => (
              <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </nav>

          {tab !== "movies" && <CrudPanel key={tab} resource={tab} cfg={RESOURCES[tab]} />}

          {tab === "movies" && (
            <>

              {/* Add a movie */}
              <section className="panel">
                <h2>Add a movie</h2>
                <div className="movie-form">
                  <input
                    placeholder="Movie title..."
                    value={newMovie.title}
                    onChange={(e) => setNew("title", e.target.value)}
                  />

                  <input
                    placeholder="Release year..."
                    type="number"
                    value={newMovie.releaseYear}
                    onChange={(e) => setNew("releaseYear", e.target.value)}
                  />

                  <input
                    placeholder="Poster image URL (https://...)"
                    value={newMovie.posterURL}
                    onChange={(e) => setNew("posterURL", e.target.value)}
                  />

                  <textarea
                    placeholder="Description..."
                    value={newMovie.description}
                    onChange={(e) => setNew("description", e.target.value)}
                  />

                  <Picker title="Genres" options={genres} label={(g) => g.genreName}
                    value={newMovie.genreIds} onChange={(v) => setNew("genreIds", v)} />

                  <Picker title="Directors" options={directors} label={fullName}
                    value={newMovie.directorIds} onChange={(v) => setNew("directorIds", v)} />

                  <CastPicker actors={actors} value={newMovie.cast} onChange={(v) => setNew("cast", v)} />

                  <input
                    placeholder="Duration (minutes)..."
                    type="number"
                    value={newMovie.duration}
                    onChange={(e) => setNew("duration", e.target.value)}
                  />

                  <input
                    placeholder="Rating (0-10)..."
                    type="number"
                    step="0.1"
                    value={newMovie.rating}
                    onChange={(e) => setNew("rating", e.target.value)}
                  />

                  <label className="oscar-check" htmlFor="oscar">
                    <input
                      id="oscar"
                      type="checkbox"
                      checked={newMovie.receivedOscar}
                      onChange={(e) => setNew("receivedOscar", e.target.checked)}
                    />
                    Received Oscar
                  </label>

                  <button className="submit-btn" onClick={onSubmitMovie}>
                    Submit Movie
                  </button>
                </div>
              </section>

              {movieListSection}

              {detailSection}

              {/* only Update the form when a movie is selected */}
              {selectedMovie && (
                <section className="panel">
                  <h2>Update: {selectedMovie.title}</h2>
                  <div className="update-form">
                    <input
                      placeholder="New title..."
                      value={edits[selectedMovie.id]?.title || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "title", e.target.value)}
                    />

                    <input
                      type="number"
                      placeholder="New release year..."
                      value={edits[selectedMovie.id]?.year || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "year", e.target.value)}
                    />

                    <input
                      placeholder="New poster image URL..."
                      value={edits[selectedMovie.id]?.imageUrl || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "imageUrl", e.target.value)}
                    />

                    <textarea
                      placeholder="New description..."
                      value={edits[selectedMovie.id]?.description || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "description", e.target.value)}
                    />

                    <Picker title="Genres" options={genres} label={(g) => g.genreName}
                    value={edits[selectedMovie.id]?.genreIds ?? selectedMovie.genreIds} onChange={(v) => handleEditChange(selectedMovie.id, "genreIds", v)} />

                  <Picker title="Directors" options={directors} label={fullName}
                    value={edits[selectedMovie.id]?.directorIds ?? selectedMovie.directorIds} onChange={(v) => handleEditChange(selectedMovie.id, "directorIds", v)} />

                  <CastPicker actors={actors} value={edits[selectedMovie.id]?.cast ?? castOf(selectedMovie.id)}
                      onChange={(v) => handleEditChange(selectedMovie.id, "cast", v)} />

                    <input
                      type="number"
                      placeholder="New duration (minutes)..."
                      value={edits[selectedMovie.id]?.duration || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "duration", e.target.value)}
                    />

                    <input
                      type="number"
                      step="0.1"
                      placeholder="New rating (0-10)..."
                      value={edits[selectedMovie.id]?.rating ?? ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "rating", e.target.value)}
                    />

                    <select
                      value={edits[selectedMovie.id]?.oscar || ""}
                      onChange={(e) => handleEditChange(selectedMovie.id, "oscar", e.target.value)}
                    >
                      <option value="">Oscar: no change</option>
                      <option value="yes">Received Oscar</option>
                      <option value="no">No Oscar</option>
                    </select>

                    <div className="form-actions">
                      <button className="submit-btn" onClick={() => updateMovie(selectedMovie.id)}>
                        Update Movie
                      </button>
                      <button onClick={() => setSelectedId(null)}>Cancel</button>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default App;
