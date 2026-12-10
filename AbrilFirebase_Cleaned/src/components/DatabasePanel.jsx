import { useEffect, useState } from "react";
import { Timestamp } from "firebase/firestore";

import {
  getOwnedRecords,
  saveRecord,
  deleteRecord
} from "../services/apiService"; // all records now go through the REST API

import "./DatabasePanel.css";

const collections = [
  {
    name: "movies",
    label: "Movies",
    idField: "movieId",
    fields: [
      { name: "title", label: "Movie Title", type: "text" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "releaseYear", label: "Release Year", type: "number" },
      { name: "genreId", label: "Genre", type: "select", source: "genres", sourceLabel: "genreName" },
      { name: "directorId", label: "Director", type: "select", source: "directors", sourceLabel: "firstName" },
      { name: "duration", label: "Duration (minutes)", type: "number" },
      { name: "rating", label: "Rating", type: "number" },
      { name: "receivedOscar", label: "Received Oscar", type: "checkbox" },
      { name: "posterURL", label: "Poster URL", type: "text" }
    ]
  },
  {
    name: "genres",
    label: "Genres",
    idField: "genreId",
    fields: [
      { name: "genreName", label: "Genre Name", type: "text" },
      { name: "description", label: "Description", type: "textarea" }
    ]
  },
  {
    name: "directors",
    label: "Directors",
    idField: "directorId",
    fields: [
      { name: "firstName", label: "First Name", type: "text" },
      { name: "lastName", label: "Last Name", type: "text" },
      { name: "nationality", label: "Nationality", type: "text" },
      { name: "birthyear", label: "Birth Year", type: "number" }
    ]
  },
  {
    name: "actors",
    label: "Actors",
    idField: "actorId",
    fields: [
      { name: "firstName", label: "First Name", type: "text" },
      { name: "lastName", label: "Last Name", type: "text" },
      { name: "nationality", label: "Nationality", type: "text" },
      { name: "birthyear", label: "Birth Year", type: "number" }
    ]
  },
  {
    name: "reviews",
    label: "Reviews",
    idField: "reviewId",
    fields: [
      { name: "movieId", label: "Movie", type: "select", source: "movies", sourceLabel: "title" },
      { name: "reviewerName", label: "Reviewer Name", type: "text" },
      { name: "rating", label: "Rating", type: "number" },
      { name: "comment", label: "Comment", type: "textarea" },
      { name: "reviewDate", label: "Review Date", type: "date" }
    ]
  }
];

export default function DatabasePanel({ currentUser }) {
  const [active, setActive] = useState("movies");

  if (!currentUser) {
    return <p className="error-message">Please log in first.</p>;
  }

  return (
    <section className="database-panel">
      <div className="database-panel-heading">
        <h2 className="card-header">DATABASE MANAGEMENT</h2>
      </div>

      <nav className="database-tabs">
        {collections.map((item) => (
          <button
            key={item.name}
            className="primary-button"
            onClick={() => setActive(item.name)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {collections.map((item) =>
        active === item.name ? (
          <CollectionManager
            key={item.name}
            config={item}
            uid={currentUser.uid}
            hideCreate={item.name === "reviews"}
          />
        ) : null
      )}
    </section>
  );
}

function CollectionManager({ config, uid, hideCreate = false }) {
  const [records, setRecords] = useState([]);
  const [options, setOptions] = useState({});
  const [form, setForm] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadData = async () => {
    setLoading(true);
    setError("");

    try {
      const result = await getOwnedRecords(config.name, uid);
      setRecords(result);

      const sources = [
        ...new Set(
          config.fields
            .filter((field) => field.source)
            .map((field) => field.source)
        )
      ];

      const optionData = {};

      for (const source of sources) {
        optionData[source] = await getOwnedRecords(source, uid);
      }

      setOptions(optionData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [config.name, uid]);

  const handleChange = (name, value) => {
    setForm((previous) => ({
      ...previous,
      [name]: value
    }));
  };

  const resetForm = () => {
    setForm({});
    setEditingId(null);
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setError("");

    try {
      const data = {};

      for (const field of config.fields) {
        let value = form[field.name];

        if (field.type === "number") {
          value = Number(value);

          if (!Number.isFinite(value)) {
            throw new Error(`${field.label} must be a valid number.`);
          }
        }

        if (field.type === "date") {
          if (!value) throw new Error("Please select a review date.");

          value = Timestamp.fromDate(
            new Date(`${value}T12:00:00`)
          );
        }

        if (field.type === "checkbox") {
          value = Boolean(value);
        }

        if (field.type === "select" && !value) {
          throw new Error(`Please select ${field.label}.`);
        }

        if (
          field.type !== "checkbox" &&
          field.type !== "date" &&
          (!value && value !== 0)
        ) {
          throw new Error(`${field.label} is required.`);
        }

        if (typeof value === "string") {
          value = value.trim();
        }

        if (field.type !== "checkbox" && !value && value !== 0) {
          throw new Error(`${field.label} is required.`);
        }

        data[field.name] = value;
      }

      if (
        config.name === "movies" &&
        (
          data.releaseYear < 1888 ||
          data.rating < 0 ||
          data.rating > 10 ||
          data.duration <= 0
        )
      ) {
        throw new Error(
          "Check the movie year, duration, and 0–10 rating."
        );
      }

      if (config.name === "movies" && data.posterURL) {
        try {
          const url = new URL(data.posterURL);

          if (!["http:", "https:"].includes(url.protocol)) {
            throw new Error();
          }
        } catch {
          throw new Error("Enter a valid poster URL.");
        }
      }

      if (
        config.name === "reviews" &&
        (data.rating < 0 || data.rating > 10)
      ) {
        throw new Error(
          "Review rating must be between 0 and 10."
        );
      }

      if (
        ["actors", "directors"].includes(config.name) &&
        (
          data.birthyear < 0 ||
          data.birthyear > new Date().getFullYear()
        )
      ) {
        throw new Error("Enter a valid birth year.");
      }

      if (config.name === "movieActors" && editingId) {
        if (
          data.movieId !== editingId.split("_")[0] ||
          data.actorId !== editingId.substring(
            editingId.indexOf("_") + 1
          )
        ) {
          throw new Error(
            "To change the movie or actor, delete this assignment and create a new one."
          );
        }
      }

      await saveRecord(
        config.name,
        config.idField,
        data,
        uid,
        editingId
      );

      resetForm();
      await loadData();

      alert("Record saved successfully!");
    } catch (err) {
      setError(err.message);
    }
  };

  const handleEdit = (record) => {
    const values = {};

    for (const field of config.fields) {
      let value = record[field.name];

      if (field.type === "date" && value?.toDate) {
        value = value.toDate().toISOString().slice(0, 10);
      }

      if (field.type === "checkbox") {
        value = Boolean(value);
      }

      values[field.name] = value ?? "";
    }

    setForm(values);
    setEditingId(record.id);
  };

  const handleDelete = async (record) => {
    if (!window.confirm("Are you sure you want to delete this record?")) {
      return;
    }

    try {
      await deleteRecord(config.name, record.id, uid);
      await loadData();

      alert("Record deleted successfully!");
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="collection-manager">
      {!hideCreate && <h3>{config.label}</h3>}

      {error && <p className="error-message">{error}</p>}

      {(!hideCreate || editingId) && (
        <form onSubmit={handleSave} className="input-group">
          {config.fields.map((field) => (
            <label key={field.name}>
              {field.label}

              {field.type === "select" ? (
                <select
                  className="flash-input"
                  value={form[field.name] || ""}
                  onChange={(e) =>
                    handleChange(field.name, e.target.value)
                  }
                  required
                >
                  <option value="">
                    Select {field.label}
                  </option>

                  {(options[field.source] || []).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option[field.sourceLabel]}
                      {field.source === "directors" ||
                      field.source === "actors"
                        ? ` ${option.lastName}`
                        : ""}
                    </option>
                  ))}
                </select>
              ) : field.type === "textarea" ? (
                <textarea
                  className="flash-input"
                  value={form[field.name] || ""}
                  onChange={(e) =>
                    handleChange(field.name, e.target.value)
                  }
                  required
                />
              ) : field.type === "checkbox" ? (
                <input
                  type="checkbox"
                  checked={Boolean(form[field.name])}
                  onChange={(e) =>
                    handleChange(field.name, e.target.checked)
                  }
                />
              ) : (
                <input
                  className="flash-input"
                  type={field.type}
                  value={form[field.name] ?? ""}
                  onChange={(e) =>
                    handleChange(field.name, e.target.value)
                  }
                  required
                />
              )}
            </label>
          ))}

          {!hideCreate && !editingId && (
            <button
              className="primary-button"
              disabled={loading}
            >
              ADD RECORD
            </button>
          )}

          {editingId && (
            <button
              className="primary-button"
              disabled={loading}
            >
              UPDATE RECORD
            </button>
          )}

          {editingId && (
            <button
              type="button"
              className="update-button"
              onClick={resetForm}
            >
              CANCEL EDITING
            </button>
          )}
        </form>
      )}

      <h3>Existing {config.label}</h3>

      {loading ? (
        <p>Loading records...</p>
      ) : records.length === 0 ? (
        <p>No records found.</p>
      ) : (
        <div className="record-list">
          {records.map((record) => (
            <div className="movie-card" key={record.id}>
              {config.fields.map((field) => {
                const value = record[field.name];

                let display = value;

                if (field.type === "select") {
                  const related = (options[field.source] || []).find(
                    (item) => item.id === value
                  );

                  display = related
                    ? `${related[field.sourceLabel]}${
                        related.lastName
                          ? " " + related.lastName
                          : ""
                      }`
                    : "Missing reference";
                }

                if (field.type === "date" && value?.toDate) {
                  display = value.toDate().toLocaleDateString();
                }

                if (field.type === "checkbox") {
                  display = value ? "Yes" : "No";
                }

                return (
                  <p key={field.name}>
                    <strong>{field.label}:</strong>{" "}
                    {String(display ?? "")}
                  </p>
                );
              })}

              <div className="update-row">
                <button
                  className="update-button"
                  onClick={() => handleEdit(record)}
                >
                  EDIT
                </button>

                <button
                  className="delete-button"
                  onClick={() => handleDelete(record)}
                >
                  DELETE
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {config.name === "movies" && (
        <MovieCastManager uid={uid} />
      )}
    </div>
  );
}

function MovieCastManager({ uid }) {
  const [movies, setMovies] = useState([]);
  const [actors, setActors] = useState([]);
  const [assignments, setAssignments] = useState([]);

  const [selectedMovie, setSelectedMovie] = useState("");
  const [selectedActor, setSelectedActor] = useState("");
  const [characterName, setCharacterName] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadData = async () => {
    setLoading(true);
    setError("");

    try {
      const [movieData, actorData, assignmentData] =
        await Promise.all([
          getOwnedRecords("movies", uid),
          getOwnedRecords("actors", uid),
          getOwnedRecords("movieActors", uid)
        ]);

      setMovies(movieData);
      setActors(actorData);
      setAssignments(assignmentData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [uid]);

  const handleAssignActor = async (event) => {
    event.preventDefault();
    setError("");

    if (!selectedMovie || !selectedActor || !characterName.trim()) {
      setError("Please complete all fields.");
      return;
    }

    try {
      await saveRecord(
        "movieActors",
        "movieActorId",
        {
          movieId: selectedMovie,
          actorId: selectedActor,
          characterName: characterName.trim()
        },
        uid
      );

      setSelectedActor("");
      setCharacterName("");

      await loadData();

      alert("Actor successfully assigned to the movie!");
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRemoveActor = async (assignment) => {
    if (!window.confirm("Remove this actor from the movie?")) {
      return;
    }

    try {
      await deleteRecord("movieActors", assignment.id, uid);
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const movieAssignments = assignments.filter(
    (item) => item.movieId === selectedMovie
  );

  return (
    <div className="collection-manager">
      <h3>Manage Movie Cast</h3>

      {error && <p className="error-message">{error}</p>}

      <form onSubmit={handleAssignActor} className="input-group">
        <label>
          Select Movie

          <select
            className="flash-input"
            value={selectedMovie}
            onChange={(e) => setSelectedMovie(e.target.value)}
            required
          >
            <option value="">Select a movie</option>

            {movies.map((movie) => (
              <option key={movie.id} value={movie.id}>
                {movie.title}
              </option>
            ))}
          </select>
        </label>

        <label>
          Select Existing Actor

          <select
            className="flash-input"
            value={selectedActor}
            onChange={(e) => setSelectedActor(e.target.value)}
            required
          >
            <option value="">Select an actor</option>

            {actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.firstName} {actor.lastName}
              </option>
            ))}
          </select>
        </label>

        <label>
          Character Name

          <input
            className="flash-input"
            type="text"
            value={characterName}
            onChange={(e) => setCharacterName(e.target.value)}
            placeholder="Enter character name"
            required
          />
        </label>

        <button
          type="submit"
          className="primary-button"
          disabled={loading}
        >
          ASSIGN ACTOR TO MOVIE
        </button>
      </form>

      <h3>Assigned Actors</h3>

      {!selectedMovie ? (
        <p>Select a movie to view its assigned actors.</p>
      ) : loading ? (
        <p>Loading actors...</p>
      ) : movieAssignments.length === 0 ? (
        <p>No actors assigned to this movie yet.</p>
      ) : (
        <div className="record-list">
          {movieAssignments.map((assignment) => {
            const actor = actors.find(
              (item) => item.id === assignment.actorId
            );

            return (
              <div className="movie-card" key={assignment.id}>
                <p>
                  <strong>Actor:</strong>{" "}
                  {actor
                    ? `${actor.firstName} ${actor.lastName}`
                    : "Actor not found"}
                </p>

                <p>
                  <strong>Character:</strong>{" "}
                  {assignment.characterName}
                </p>

                <button
                  type="button"
                  className="delete-button"
                  onClick={() => handleRemoveActor(assignment)}
                >
                  REMOVE ACTOR
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}