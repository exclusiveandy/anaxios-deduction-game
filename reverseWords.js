// Word lists for the Reverse game, grouped by category and difficulty.
//   easy   = 1–2 syllables      medium = 3–4 syllables      hard = 5–8 syllables
// To add a category: add { id, name, emoji, easy: [...], medium: [...], hard: [...] } (keep `id` unique).
const w = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

export const REVERSE_LEVELS = [
  { id: 'easy', label: 'Easy', emoji: '🟢', note: '1–2 syllables' },
  { id: 'medium', label: 'Medium', emoji: '🟡', note: '3–4 syllables' },
  { id: 'hard', label: 'Hard', emoji: '🔴', note: '5–8 syllables' },
  { id: 'mixed', label: 'Mixed', emoji: '🎲', note: 'all levels' },
];

export const REVERSE_CATEGORIES = [
  { id: 'rv-directors', name: 'Film Directors', emoji: '🎬',
    easy: w('Nolan, Burton, Lucas, Kubrick, Hitchcock, Scott, Fincher, Peele, Lee, Craven'),
    medium: w('Steven Spielberg, James Cameron, Peter Jackson, Ridley Scott, Guy Ritchie, Stanley Kubrick, Wes Anderson, George Lucas, Tim Burton, Taika Waititi'),
    hard: w('Quentin Tarantino, Christopher Nolan, Martin Scorsese, Francis Ford Coppola, Guillermo del Toro, Denis Villeneuve, Kathryn Bigelow, Paul Thomas Anderson, Hayao Miyazaki, Akira Kurosawa') },
  { id: 'rv-athletes', name: 'Athletes', emoji: '🥊',
    easy: w('Messi, Jordan, Curry, Tyson, LeBron, Neymar, Kobe, Bolt, Woods, Pele'),
    medium: w('Manny Pacquiao, Floyd Mayweather, Michael Jordan, Lionel Messi, Tiger Woods, Mike Tyson, Usain Bolt, Stephen Curry, Kobe Bryant, Rafael Nadal'),
    hard: w('Cristiano Ronaldo, Muhammad Ali, Roger Federer, Serena Williams, Novak Djokovic, Giannis Antetokounmpo, Lewis Hamilton, Diego Maradona') },
  { id: 'rv-musicians', name: 'Singers & Bands', emoji: '🎤',
    easy: w('Adele, Drake, Queen, Sia, Coldplay, Prince, Elvis, Abba, Lorde, Usher'),
    medium: w('Taylor Swift, Justin Bieber, Ed Sheeran, Lady Gaga, Bruno Mars, Katy Perry, Michael Jackson, Billie Eilish, Harry Styles, The Beatles'),
    hard: w('Ariana Grande, Freddie Mercury, Justin Timberlake, Wolfgang Amadeus Mozart, Ludwig van Beethoven, Christina Aguilera, Beyonce Knowles') },
  { id: 'rv-actors', name: 'Actors', emoji: '🌟',
    easy: w('Brad Pitt, Tom Hanks, Will Smith, The Rock, Vin Diesel, Nicolas Cage, Tom Hardy, Chris Pine, Jolie, Clooney'),
    medium: w('Johnny Depp, Tom Cruise, Emma Watson, Jackie Chan, Morgan Freeman, Meryl Streep, Nicole Kidman, Dwayne Johnson, Tom Holland, Ryan Reynolds'),
    hard: w('Leonardo DiCaprio, Arnold Schwarzenegger, Benedict Cumberbatch, Robert Downey Junior, Scarlett Johansson, Samuel L Jackson, Jennifer Lawrence, Jennifer Aniston, Anthony Hopkins, Sylvester Stallone') },
  { id: 'rv-movies', name: 'Movies', emoji: '🎞️',
    easy: w('Frozen, Jaws, Up, Cars, Shrek, Coco, Grease, Rocky, Joker, Barbie'),
    medium: w('Spider-Man, Jurassic Park, Toy Story, Finding Nemo, The Lion King, Iron Man, Inception, Gladiator, Titanic, Avatar'),
    hard: w('Pirates of the Caribbean, The Lord of the Rings, Django Unchained, Inglourious Basterds, The Shawshank Redemption, Mission Impossible, Teenage Mutant Ninja Turtles, Guardians of the Galaxy, Avengers Endgame, The Dark Knight Rises') },
  { id: 'rv-food', name: 'Food', emoji: '🍜',
    easy: w('Pizza, Rice, Steak, Taco, Soup, Bread, Pasta, Burger, Sushi, Noodles'),
    medium: w('Spaghetti, Hamburger, Pineapple, Watermelon, Cheesecake, Fried Chicken, Lasagna, Sinigang, Chicken Rice, Chocolate'),
    hard: w('Spaghetti Carbonara, Chicken Parmigiana, Strawberry Cheesecake, Pineapple Upside Down Cake, Hawaiian Pizza, Chocolate Chip Cookies, Macaroni and Cheese, Singapore Chilli Crab, Kentucky Fried Chicken, Chicken Adobo') },
  { id: 'rv-animals', name: 'Animals', emoji: '🐾',
    easy: w('Cat, Dog, Fish, Bird, Bear, Lion, Duck, Frog, Shark, Horse'),
    medium: w('Elephant, Crocodile, Kangaroo, Butterfly, Alligator, Orangutan, Flamingo, Armadillo, Chameleon, Rhinoceros'),
    hard: w('Hippopotamus, Tyrannosaurus Rex, Velociraptor, Tasmanian Devil, Komodo Dragon, Mountain Gorilla, African Elephant, Giant Anteater, Siberian Tiger') },
  { id: 'rv-places', name: 'Places', emoji: '📍',
    easy: w('Paris, Rome, Cebu, Bali, Dubai, Seoul, Tokyo, Hanoi, Bangkok, London'),
    medium: w('Singapore, Philippines, Manila, Australia, Switzerland, Disneyland, Santorini, Great Wall, Eiffel Tower, Boracay'),
    hard: w('Statue of Liberty, Leaning Tower of Pisa, Marina Bay Sands, Great Barrier Reef, Niagara Falls, Sydney Opera House, Buckingham Palace, Mayon Volcano, Bermuda Triangle, Mount Kilimanjaro') },
  { id: 'rv-objects', name: 'Everyday Objects', emoji: '🎒',
    easy: w('Cup, Chair, Phone, Spoon, Lamp, Key, Clock, Shoe, Bag, Door'),
    medium: w('Umbrella, Computer, Bicycle, Calculator, Television, Microwave, Telephone, Camera, Elevator, Backpack'),
    hard: w('Refrigerator, Air Conditioner, Vacuum Cleaner, Television Remote, Mosquito Repellent, Rechargeable Battery, Electric Toothbrush, Microwave Oven, Motorcycle Helmet, Refrigerator Magnet') },
];

// the words of one category for the chosen level; every word carries its own level so "mixed" can show it
export const reverseWordsFor = (cat, level) => {
  const ids = level === 'mixed' ? ['easy', 'medium', 'hard'] : [level];
  return ids.flatMap((l) => cat[l].map((word) => ({ w: word, level: l })));
};
