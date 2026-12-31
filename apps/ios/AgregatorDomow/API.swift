import Foundation

// Kształty odpowiedzi serwera, te same co w apps/web/src/api.ts.

struct PortalInfo: Decodable, Identifiable {
    let id: String
    let label: String
    let enabled: Bool
    let blockedAt: Double?
    let radius: Bool?
}

struct Place: Decodable, Identifiable {
    let id: Int
    let name: String
}

struct Criteria: Codable {
    var placeIds: [Int]
    var priceMin: Double?
    var priceMax: Double?
    var areaMin: Double?
    var areaMax: Double?
    var plotMin: Double?
    var plotMax: Double?
    var roomsMin: Double?
    var market: String?
    var privateOnly: Bool?
    /// Brak znaczy „wszystkie portale”.
    var sources: [String]?
    var radiusKm: Int?
}

struct SourceRun: Decodable {
    let source: String
    let status: String
    let found: Int
    let error: String?
}

struct SavedSearch: Decodable, Identifiable {
    let id: Int
    let name: String
    let lastRunAt: Double?
    let runs: [SourceRun]
    let running: Bool
    let total: Int
    let fresh: Int
}

struct ListingLink: Decodable, Hashable {
    let source: String
    let url: String
}

struct Geo: Decodable, Equatable {
    let lat: Double
    let lon: Double
    let street: String?
    let radius: Double?
    let fromLocality: Bool
}

struct Located: Decodable {
    let geo: Geo?
    let location: String?
    let notes: [String]
}

/// Ogłoszenie, które może być usuniętym domem wystawionym ponownie.
struct Relisted: Decodable, Hashable {
    let source: String
    let url: String
    let title: String
    let price: Double?
    let areaM2: Double?
    let imageUrl: String?
    let sameText: Bool
}

/// Oferta z listy wyników albo z grupy; serwer nazywa w nich część pól inaczej.
struct Offer: Identifiable {
    let id: Int
    var title: String
    var image: String?
    var price: Double?
    var areaM2: Double?
    var plotM2: Double?
    var rooms: Double?
    var location: String?
    var links: [ListingLink]
    var status: String?
    var note: String?
    var isNew = false
    var groupIds: [Int] = []
    /// Tylko na kartach w grupach: kiedy sprawdzono, skąd zniknęło ogłoszenie i co się zmieniło.
    var checkedAt: Double?
    var gone: [String] = []
    var changes: [String] = []
    /// Do kiedy serwer obserwuje usunięte ogłoszenie i co mogło je zastąpić.
    var watchUntil: Double?
    var relisted: [Relisted] = []
    /// Na kartach w grupach, gdy serwer zna już położenie.
    var geo: Geo?
}

extension Offer: Decodable {
    private enum Keys: String, CodingKey {
        case id, offerId, title, image, imageUrl, price, areaM2, plotM2, rooms, location
        case links, listings, status, note, isNew, groupIds, checkedAt, gone, changes, geo, watchUntil, relisted
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decodeIfPresent(Int.self, forKey: .offerId) ?? c.decode(Int.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        image = try c.decodeIfPresent(String.self, forKey: .image) ?? c.decodeIfPresent(String.self, forKey: .imageUrl)
        price = try c.decodeIfPresent(Double.self, forKey: .price)
        areaM2 = try c.decodeIfPresent(Double.self, forKey: .areaM2)
        plotM2 = try c.decodeIfPresent(Double.self, forKey: .plotM2)
        rooms = try c.decodeIfPresent(Double.self, forKey: .rooms)
        location = try c.decodeIfPresent(String.self, forKey: .location)
        links = try c.decodeIfPresent([ListingLink].self, forKey: .links) ?? c.decode([ListingLink].self, forKey: .listings)
        status = try c.decodeIfPresent(String.self, forKey: .status)
        note = try c.decodeIfPresent(String.self, forKey: .note)
        isNew = try c.decodeIfPresent(Bool.self, forKey: .isNew) ?? false
        groupIds = try c.decodeIfPresent([Int].self, forKey: .groupIds) ?? []
        checkedAt = try c.decodeIfPresent(Double.self, forKey: .checkedAt)
        gone = try c.decodeIfPresent([String].self, forKey: .gone) ?? []
        changes = try c.decodeIfPresent([String].self, forKey: .changes) ?? []
        geo = try c.decodeIfPresent(Geo.self, forKey: .geo)
        watchUntil = try c.decodeIfPresent(Double.self, forKey: .watchUntil)
        relisted = try c.decodeIfPresent([Relisted].self, forKey: .relisted) ?? []
    }
}

struct OfferGroup: Decodable, Identifiable {
    let id: Int
    let name: String
    let count: Int
    let cover: String?
    /// Grupa, w której ta leży jako podgrupa; `path` to nazwy od poziomu głównego.
    let parentId: Int?
    let path: String
    let subgroups: Int
}

/// Oferta znaleziona przy szukaniu we wszystkich grupach.
struct GroupedOffer: Decodable, Identifiable {
    struct Membership: Decodable {
        let id: Int
        let name: String
    }

    var offer: Offer
    let groups: [Membership]
    var id: Int { offer.id }

    private enum Keys: String, CodingKey { case groups }

    init(from decoder: Decoder) throws {
        offer = try Offer(from: decoder)
        groups = try decoder.container(keyedBy: Keys.self).decode([Membership].self, forKey: .groups)
        offer.groupIds = groups.map(\.id)
    }
}

struct GroupDetail: Decodable {
    let name: String
    var items: [Offer]
}

struct Change: Decodable, Identifiable {
    let id: Int
    let offerId: Int
    let title: String
    let text: String
}

struct Updates: Decodable {
    let checking: Bool
    let changes: [Change]
}

struct OfferDetails: Decodable {
    let url: String?
    let description: String?
    let notes: [String]
}

struct Candidate: Decodable, Identifiable {
    let offerId: Int
    let links: [ListingLink]
    let title: String
    let price: Double?
    let imageUrl: String?
    var id: Int { offerId }
}

struct Elsewhere: Decodable {
    var offerId: Int
    var merged: [String]
    var candidates: [Candidate]
    let notes: [String]
}

struct Added: Decodable {
    let offerId: Int
    let title: String
    let alreadyThere: Bool
}

struct Merged: Decodable { let offerId: Int }
struct Created: Decodable { let id: Int }
private struct Ignored: Decodable {}
private struct Failure: Decodable { let message: String }

/// Statusy z packages/core/src/statuses.ts.
enum OfferStatus: String, CaseIterable, Identifiable {
    case interested, waiting
    var id: String { rawValue }
    var label: String {
        switch self {
        case .interested: "Interesuje mnie"
        case .waiting: "Czekam na odpowiedź"
        }
    }
}

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct API {
    static let addressKey = "serverAddress"
    /// W symulatorze to komputer, na którym działa aplikacja serwera.
    static let defaultAddress = "http://127.0.0.1:8787"

    let base: URL

    static var current: API {
        API(address: UserDefaults.standard.string(forKey: addressKey) ?? defaultAddress)
    }

    init(address: String) {
        let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
        let full = trimmed.contains("://") ? trimmed : "http://\(trimmed)"
        base = URL(string: full) ?? URL(string: API.defaultAddress)!
    }

    /// Zdjęcia zapisane na serwerze mają ścieżki względne, zdjęcia z portali pełne adresy.
    func url(_ path: String) -> URL? { URL(string: path, relativeTo: base)?.absoluteURL }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try await send("GET", path)
    }

    func send<T: Decodable>(_ method: String, _ path: String, _ body: (any Encodable)? = nil) async throws -> T {
        guard let url = url(path) else { throw APIError(message: "Zły adres serwera.") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        // szukanie domu na innych portalach potrafi trwać ponad minutę
        request.timeoutInterval = 180
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch let error as URLError where error.code != .cancelled {
            throw APIError(message: "Nie mogę połączyć się z serwerem \(base.absoluteString). Czy aplikacja na komputerze działa?")
        }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let message = (try? JSONDecoder().decode(Failure.self, from: data))?.message
            throw APIError(message: message ?? "Błąd serwera \(code).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Dla zapisów, których odpowiedzi nie potrzebujemy.
    func perform(_ method: String, _ path: String, _ body: (any Encodable)? = nil) async throws {
        let _: Ignored = try await send(method, path, body)
    }
}
