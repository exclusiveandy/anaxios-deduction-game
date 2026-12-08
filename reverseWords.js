// Word lists for the Reverse game: popular, well-known words grouped by category and difficulty.
//   easy   = 1–2 syllables      medium = 3–4 syllables      hard = 5–8 syllables
// To add a category: add { id, name, emoji, easy: [...], medium: [...], hard: [...] } (keep `id` unique).
const w = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

export const REVERSE_LEVELS = [
  { id: 'easy', label: 'Easy', emoji: '🟢', note: '1–2 syllables · short and snappy' },
  { id: 'medium', label: 'Medium', emoji: '🟡', note: '3–4 syllables · a bit longer' },
  { id: 'hard', label: 'Hard', emoji: '🔴', note: '5–8 syllables · long names and titles' },
  { id: 'mixed', label: 'Mixed', emoji: '🎲', note: 'a surprise from every level' },
];

export const REVERSE_CATEGORIES = [
  { id: 'rv-musicians', name: 'Singers & Bands', emoji: '🎤',
    easy: w('Adele, Drake, Queen, Sia, Coldplay, Eminem, Rihanna, Shakira, Beyonce, Madonna, Elvis, Abba, Usher, Rosé, BTS, Blackpink'),
    medium: w('Taylor Swift, Justin Bieber, Ed Sheeran, Lady Gaga, Bruno Mars, Katy Perry, Michael Jackson, Billie Eilish, Harry Styles, The Beatles, Selena Gomez, Dua Lipa, The Weeknd, Sarah Geronimo, One Direction, Maroon Five'),
    hard: w('Ariana Grande, Freddie Mercury, Justin Timberlake, Christina Aguilera, Olivia Rodrigo, Jennifer Lopez, Red Hot Chili Peppers, Imagine Dragons, Backstreet Boys, Fall Out Boy, Arctic Monkeys, Demi Lovato') },
  { id: 'rv-actors', name: 'Actors', emoji: '🌟',
    easy: w('Brad Pitt, Tom Hanks, Will Smith, The Rock, Vin Diesel, Tom Hardy, Zendaya, Keanu Reeves, Jackie Chan, Adam Sandler, Ryan Gosling, Jason Statham, Chris Evans, Tom Cruise'),
    medium: w('Johnny Depp, Emma Watson, Morgan Freeman, Meryl Streep, Nicole Kidman, Dwayne Johnson, Tom Holland, Ryan Reynolds, Margot Robbie, Chris Hemsworth, Angelina Jolie, Robert Pattinson, Timothee Chalamet, Kathryn Bernardo, Daniel Padilla'),
    hard: w('Leonardo DiCaprio, Arnold Schwarzenegger, Benedict Cumberbatch, Robert Downey Junior, Scarlett Johansson, Samuel L Jackson, Jennifer Lawrence, Jennifer Aniston, Anthony Hopkins, Sylvester Stallone, Gal Gadot, Natalie Portman') },
  { id: 'rv-movies', name: 'Movies', emoji: '🎞️',
    easy: w('Frozen, Jaws, Up, Cars, Shrek, Coco, Grease, Rocky, Joker, Barbie, Avatar, Titanic, Moana, Encanto, Oppenheimer, Matrix, Wonka, Dune'),
    medium: w('Spider-Man, Jurassic Park, Toy Story, Finding Nemo, The Lion King, Iron Man, Inception, Gladiator, Black Panther, Aquaman, Harry Potter, Star Wars, Home Alone, Kung Fu Panda, Despicable Me, Beauty and the Beast'),
    hard: w('Pirates of the Caribbean, The Lord of the Rings, Mission Impossible, Teenage Mutant Ninja Turtles, Guardians of the Galaxy, Avengers Endgame, The Dark Knight Rises, Fast and Furious, Hunger Games, Everything Everywhere All at Once, Indiana Jones, Back to the Future') },
  { id: 'rv-food', name: 'Food & Drinks', emoji: '🍜',
    easy: w('Pizza, Rice, Steak, Taco, Soup, Bread, Pasta, Burger, Sushi, Noodles, Ramen, Coffee, Bacon, Donut, Boba, Pancake, Adobo, Fries'),
    medium: w('Spaghetti, Hamburger, Pineapple, Watermelon, Cheesecake, Fried Chicken, Lasagna, Sinigang, Chicken Rice, Chocolate, Ice Cream, Milk Tea, Hotdog, Spring Rolls, Sandwich, Banana Split, Halo Halo, Lechon'),
    hard: w('Spaghetti Carbonara, Chicken Parmigiana, Strawberry Cheesecake, Hawaiian Pizza, Chocolate Chip Cookies, Macaroni and Cheese, Singapore Chilli Crab, Kentucky Fried Chicken, Chicken Adobo, Pineapple Upside Down Cake, Caramel Macchiato, Banana Chocolate Pancakes') },
  { id: 'rv-animals', name: 'Animals', emoji: '🐾',
    easy: w('Cat, Dog, Fish, Bird, Bear, Lion, Duck, Frog, Shark, Horse, Tiger, Wolf, Panda, Whale, Snake, Monkey'),
    medium: w('Elephant, Crocodile, Kangaroo, Butterfly, Alligator, Orangutan, Flamingo, Armadillo, Chameleon, Rhinoceros, Dolphin, Penguin, Giraffe, Octopus, Hamster, Cockroach, Pelican, Buffalo'),
    hard: w('Hippopotamus, Tyrannosaurus Rex, Velociraptor, Tasmanian Devil, Komodo Dragon, Mountain Gorilla, African Elephant, Giant Anteater, Siberian Tiger, Philippine Eagle, Great White Shark, Bengal Tiger') },
  { id: 'rv-places', name: 'Places & Landmarks', emoji: '📍',
    easy: w('Paris, Rome, Cebu, Bali, Dubai, Seoul, Tokyo, Hanoi, Bangkok, London, Manila, Hawaii, Texas, Egypt, Japan, Disneyland'),
    medium: w('Singapore, Philippines, Australia, Switzerland, Santorini, Great Wall, Eiffel Tower, Boracay, New York, Hollywood, Las Vegas, California, Barcelona, Amsterdam, Palawan, Taj Mahal, Big Ben'),
    hard: w('Statue of Liberty, Leaning Tower of Pisa, Marina Bay Sands, Great Barrier Reef, Niagara Falls, Sydney Opera House, Buckingham Palace, Mayon Volcano, Bermuda Triangle, Mount Kilimanjaro, Chocolate Hills, Machu Picchu') },
  { id: 'rv-games', name: 'Video Games', emoji: '🎮',
    easy: w('Minecraft, Roblox, Fortnite, Pokemon, Mario, Zelda, Tetris, Pacman, Sonic, Valorant, Dota, Overwatch, Apex, Halo, Fifa, Among Us'),
    medium: w('Mobile Legends, Call of Duty, Grand Theft Auto, League of Legends, Genshin Impact, Clash of Clans, Candy Crush, Angry Birds, Street Fighter, Mortal Kombat, Counter Strike, Super Mario, Subway Surfers, Temple Run, Free Fire'),
    hard: w('The Legend of Zelda, Animal Crossing, Assassins Creed, Red Dead Redemption, Resident Evil, Final Fantasy, Plants versus Zombies, Pokemon Go, Honkai Star Rail, Legend of Zelda Breath of the Wild') },
  { id: 'rv-apps', name: 'Brands & Apps', emoji: '📱',
    easy: w('Google, Apple, Nike, Adidas, Netflix, Spotify, Tesla, Lego, Gucci, Zara, Jollibee, Lazada, Grab, Shopee, Starbucks, Samsung, Twitter, Uber'),
    medium: w('Facebook, Instagram, YouTube, TikTok, WhatsApp, McDonalds, Coca Cola, Disney Plus, Amazon Prime, Messenger, Pinterest, Snapchat, Playstation, Nintendo Switch, Burger King, Louis Vuitton, Foodpanda'),
    hard: w('Mercedes Benz, Kentucky Fried Chicken, Pizza Hut Delivery, Harley Davidson, Dunkin Donuts, Chicken Joy Bucket, Google Maps Navigation, Microsoft Office, Apple Music Streaming, Walt Disney Company') },
  { id: 'rv-cartoons', name: 'Cartoons & Anime', emoji: '🦸',
    easy: w('Naruto, Goku, Luffy, Pikachu, Mickey Mouse, Elsa, Simba, Shrek, Batman, Woody, Mario, Bluey, Doraemon, Nobita, Totoro, Minions, Garfield'),
    medium: w('Spongebob, Bugs Bunny, Donald Duck, Tom and Jerry, Winnie the Pooh, Spider-Man, Captain America, Sailor Moon, Attack on Titan, Dragon Ball, One Piece, Demon Slayer, Peppa Pig, Scooby Doo, Looney Tunes'),
    hard: w('Teenage Mutant Ninja Turtles, Powerpuff Girls, Rurouni Kenshin, My Hero Academia, Jujutsu Kaisen, Spirited Away, Avatar the Last Airbender, Adventure Time, Phineas and Ferb, Dexters Laboratory, Fullmetal Alchemist') },
  { id: 'rv-athletes', name: 'Athletes', emoji: '🥊',
    easy: w('Messi, Jordan, Curry, Tyson, LeBron, Neymar, Kobe, Bolt, Woods, Pele, Ronaldo, Federer, Nadal, Mbappe, Haaland'),
    medium: w('Manny Pacquiao, Floyd Mayweather, Michael Jordan, Lionel Messi, Tiger Woods, Mike Tyson, Usain Bolt, Stephen Curry, Kobe Bryant, Rafael Nadal, Kevin Durant, Simone Biles, Hidilyn Diaz, Carlos Yulo, Michael Phelps'),
    hard: w('Cristiano Ronaldo, Muhammad Ali, Roger Federer, Serena Williams, Novak Djokovic, Giannis Antetokounmpo, Lewis Hamilton, Diego Maradona, Kylian Mbappe, Max Verstappen, Erling Haaland, Naomi Osaka') },
  { id: 'rv-directors', name: 'Film Directors', emoji: '🎬',
    easy: w('Nolan, Burton, Lucas, Kubrick, Hitchcock, Scott, Fincher, Peele, Lee, Craven, Gerwig, Bay, Cameron, Wan'),
    medium: w('Steven Spielberg, James Cameron, Peter Jackson, Ridley Scott, Guy Ritchie, Stanley Kubrick, Wes Anderson, George Lucas, Tim Burton, Taika Waititi, Greta Gerwig, Jordan Peele, Michael Bay, James Wan'),
    hard: w('Quentin Tarantino, Christopher Nolan, Martin Scorsese, Francis Ford Coppola, Guillermo del Toro, Denis Villeneuve, Kathryn Bigelow, Paul Thomas Anderson, Hayao Miyazaki, Akira Kurosawa') },
  { id: 'rv-objects', name: 'Everyday Objects', emoji: '🎒',
    easy: w('Cup, Chair, Phone, Spoon, Lamp, Key, Clock, Shoe, Bag, Door, Pillow, Mirror, Laptop, Wallet, Remote, Charger, Towel'),
    medium: w('Umbrella, Computer, Bicycle, Calculator, Television, Microwave, Telephone, Camera, Elevator, Backpack, Toothbrush, Headphones, Flashlight, Sunglasses, Notebook, Refrigerator, Electric Fan'),
    hard: w('Air Conditioner, Vacuum Cleaner, Television Remote, Mosquito Repellent, Rechargeable Battery, Electric Toothbrush, Microwave Oven, Motorcycle Helmet, Washing Machine, Bluetooth Speaker, Wireless Headphones, Portable Charger') },
];

// the words of one category for the chosen level; every word carries its own level so "mixed" can show it
export const reverseWordsFor = (cat, level) => {
  const ids = level === 'mixed' ? ['easy', 'medium', 'hard'] : [level];
  return ids.flatMap((l) => cat[l].map((word) => ({ w: word, level: l })));
};
