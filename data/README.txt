Twiggy Genie dataset notes
==========================

The app generates a small synthetic demo catalogue if it cannot find both:
- a file whose name starts with "restaurants" and ends with ".json"
- a file named dishes*.json or menu*.json

A simple supported format is a JSON array in each file.

restaurants.json example:
[
  {
    "restaurant_id": "R1",
    "name": "Demo Kitchen",
    "city": "Hyderabad",
    "area": "Madhapur",
    "cuisines": ["South Indian"],
    "rating": 4.2,
    "lat": 17.4483,
    "lng": 78.3915,
    "opens_at": "09:00",
    "closes_at": "22:00",
    "is_open": true
  }
]

dishes.json example:
[
  {
    "dish_id": "D1",
    "restaurant_id": "R1",
    "name": "Idli",
    "cuisine": "South Indian",
    "veg_type": "veg",
    "is_jain": true,
    "spice_level": 0,
    "allergens": ["none"],
    "price": 60,
    "prep_time_min": 10,
    "rating": 4.3,
    "available": true
  }
]

Required restaurant fields: restaurant_id (or id), name, city, lat/latitude, lng/lon/longitude.
Required dish fields: dish_id (or item_id/id), restaurant_id, name, a veg/non-veg type field, and price.
The catalogue is demo data. It does not connect to restaurant POS systems, delivery partners, maps, or payment gateways.

The catalogue is seeded only when the database's restaurant table is empty. For local development, stop the server and remove/rename .pgdata only if you want to reset the local demo database. Back up data first.

The files sample-restaurants.json and sample-dishes.json are provided as editable examples.
They are fictional demo records (30 restaurants / 300 dishes), not verified businesses,
prices, ratings, opening hours, locations, inventory or delivery availability. To activate
these examples, copy them to restaurants.json and dishes.json respectively. The loader
looks for those active filenames. Back up and reset the local database only if you want
existing local accounts and orders discarded and the catalogue reseeded.
