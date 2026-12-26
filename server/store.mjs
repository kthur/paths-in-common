export function createMemoryRoomStore(options = {}) {
  const maxRooms = options.maxRooms ?? 500;
  const maxTotalRecords = options.maxTotalRecords ?? 500000;
  const ttlMs = options.ttlMs ?? 86400000;
  const rooms = new Map();

  const totalRecords = () => {
    let total = 0;
    for (const room of rooms.values()) {
      for (const person of room.people) {
        total += person.list.length;
      }
    }
    return total;
  };

  const sweep = (now = Date.now()) => {
    let removed = 0;
    for (const [id, room] of rooms) {
      if (room.expires <= now) {
        rooms.delete(id);
        removed += 1;
      }
    }
    return removed;
  };

  return {
    get(id) {
      return rooms.get(id);
    },
    set(id, room) {
      rooms.set(id, room);
      return this;
    },
    createRoom(id, room) {
      if (rooms.size >= maxRooms || totalRecords() + room.people[0].list.length > maxTotalRecords) {
        return "capacity";
      }
      rooms.set(id, room);
      return "ok";
    },
    tryJoin(id, guestPerson, limitTotal = maxTotalRecords, now = Date.now()) {
      const room = rooms.get(id);
      if (!room || room.expires <= now) {
        if (room) rooms.delete(id);
        return "not_found";
      }
      if (room.people.length !== 1) return "conflict";
      if (totalRecords() + guestPerson.list.length > limitTotal) return "capacity";
      room.people.push(guestPerson);
      room.version = (room.version ?? 1) + 1;
      room.dataVersion = (room.dataVersion ?? 1) + 1;
      if (room.cache) room.cache.clear();
      return "ok";
    },
    setPhoto(id, role, photoId, image, maxPhotos = 12) {
      const room = rooms.get(id);
      const person = role === "host" ? room?.people[0] : room?.people[1];
      if (!room || !person) return "not_found";
      if (image === null) {
        person.photos.delete(photoId);
      } else {
        if (!person.photos.has(photoId) && person.photos.size >= maxPhotos) {
          return "limit";
        }
        person.photos.set(photoId, image);
      }
      room.version = (room.version ?? 1) + 1;
      return "ok";
    },
    delete(id) {
      return rooms.delete(id);
    },
    has(id) {
      return rooms.has(id);
    },
    size() {
      return rooms.size;
    },
    totalRecords,
    sweep,
    close() {},
    stats() {
      return {
        engine: "memory",
        rooms: rooms.size,
        totalRecords: totalRecords(),
        maxRooms,
        maxTotalRecords,
        ttlMs,
      };
    },
  };
}
