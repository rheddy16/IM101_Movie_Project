// Creates all 6 collections (plus counters) with sample data.
// Run once from the api folder:  node seed.js
// Safe to run again: it uses fixed IDs, so it overwrites instead of duplicating.
const db = require('./configuration/firebaseconfig');

const now = new Date().toISOString();

const data = {
  genres: [
    { genreName: 'Animation', description: 'Animated films for all ages.' },
    { genreName: 'Drama', description: 'Character-driven, emotional stories.' },
    { genreName: 'Action', description: 'Fast-paced, stunt and fight driven films.' },
  ],
  directors: [
    { firstName: 'Chris', lastName: 'Buck', nationality: 'American', birthyear: 1958 },
    { firstName: 'Christopher', lastName: 'Nolan', nationality: 'British-American', birthyear: 1970 },
  ],
  movies: [
    { title: 'Frozen', description: 'Anna teams up with Kristoff to find her sister Elsa.', releaseYear: 2013,
      genreId: '1', directorId: '1', duration: 102, rating: 7.4, receivedOscar: true, posterURL: '' },
    { title: 'Inception', description: 'A thief enters dreams to plant an idea.', releaseYear: 2010,
      genreId: '3', directorId: '2', duration: 148, rating: 8.8, receivedOscar: true, posterURL: '' },
  ],
  actors: [
    { firstName: 'Idina', lastName: 'Menzel', nationality: 'American', birthyear: 1971 },
    { firstName: 'Leonardo', lastName: 'DiCaprio', nationality: 'American', birthyear: 1974 },
  ],
  movieActors: [
    { movieId: '1', actorId: '1', characterName: 'Elsa' },
    { movieId: '2', actorId: '2', characterName: 'Cobb' },
  ],
  reviews: [
    { movieId: '1', reviewerName: 'Juan', rating: 9, comment: 'Great movie!', reviewDate: now },
    { movieId: '2', reviewerName: 'Maria', rating: 10, comment: 'Mind-blowing.', reviewDate: now },
  ],
};

const idField = {
  genres: 'genreId', directors: 'directorId', movies: 'movieId',
  actors: 'actorId', movieActors: 'movieActorId', reviews: 'reviewId',
};

// Order matters only for readability; there are no real foreign keys in Firestore.
const order = ['genres', 'directors', 'movies', 'actors', 'movieActors', 'reviews'];

(async () => {
  try {
    for (const name of order) {
      const batch = db.batch();
      data[name].forEach((record, i) => {
        const id = String(i + 1);
        batch.set(db.collection(name).doc(id), { [idField[name]]: id, ...record });
      });
      // keep the API's counter in sync so the next POST gets the next number
      batch.set(db.collection('counters').doc(name), { last: data[name].length });
      await batch.commit();
      console.log(`✔ ${name}: ${data[name].length} documents`);
    }
    console.log('Done. Refresh the Firebase console.');
    process.exit(0);
  } catch (err) {
    console.error('Seeding failed:', err.message);
    process.exit(1);
  }
})();
