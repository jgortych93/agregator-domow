import MapKit
import SwiftUI

extension Geo {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

/// Kropka w kolorze statusu; liczba, gdy w tym miejscu jest kilka ofert.
private struct MapDot: View {
    let offers: [Offer]

    var body: some View {
        let statuses = Set(offers.map(\.status))
        let status = statuses.count == 1 ? statuses.first?.flatMap(OfferStatus.init) : nil
        ZStack {
            Circle().fill(status?.color ?? Color(red: 0x1f / 255, green: 0x6f / 255, blue: 0x4a / 255))
            Circle().stroke(.white, lineWidth: 3)
            if offers.count > 1 { Text("\(offers.count)").font(.caption2.bold()).foregroundStyle(.white) }
        }
        .frame(width: 24, height: 24)
        .shadow(radius: 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(offers.map(\.title).joined(separator: ", "))
    }
}

/// Oferty, które dzielą kropkę, np. z tej samej wsi bez podanej ulicy.
private struct Spot: Identifiable {
    let id: String
    let coordinate: CLLocationCoordinate2D
    var offers: [Offer]
}

struct GroupMap: View {
    let offers: [Offer]
    let open: (Offer) -> Void
    @State private var camera: MapCameraPosition = .automatic
    @State private var chosen: [Offer] = []

    private var spots: [Spot] {
        var found: [String: Spot] = [:]
        for offer in offers {
            guard let geo = offer.geo else { continue }
            let key = String(format: "%.3f,%.3f", geo.lat, geo.lon)
            found[key, default: Spot(id: key, coordinate: geo.coordinate, offers: [])].offers.append(offer)
        }
        return found.values.sorted { $0.id < $1.id }
    }

    var body: some View {
        Map(position: $camera, interactionModes: [.pan, .zoom]) {
            ForEach(spots) { spot in
                Annotation(spot.offers[0].title, coordinate: spot.coordinate) {
                    MapDot(offers: spot.offers)
                        .onTapGesture {
                            if spot.offers.count == 1 { open(spot.offers[0]) } else { chosen = spot.offers }
                        }
                        .accessibilityAddTraits(.isButton)
                }
                .annotationTitles(.hidden)
            }
        }
        // widok zmieniamy tylko wtedy, gdy zmieniły się miejsca, nie po każdym odświeżeniu
        .onChange(of: spots.map(\.id), initial: true) { frame() }
        .confirmationDialog("Oferty w tym miejscu", isPresented: Binding(get: { !chosen.isEmpty }, set: { if !$0 { chosen = [] } })) {
            ForEach(chosen) { offer in
                Button("\(offer.title), \(money(offer.price))") { open(offer) }
            }
        }
    }

    /// Wszystkie kropki z marginesem; pojedynczy punkt z okolicą kilku kilometrów.
    private func frame() {
        let lats = spots.map(\.coordinate.latitude), lons = spots.map(\.coordinate.longitude)
        guard let south = lats.min(), let north = lats.max(), let west = lons.min(), let east = lons.max() else { return }
        camera = .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(latitudeDelta: max((north - south) * 1.35, 0.05), longitudeDelta: max((east - west) * 1.35, 0.05))))
    }
}

struct OfferMap: View {
    let offer: Offer
    let geo: Geo

    var body: some View {
        // bez ulicy punkt oznacza całą miejscowość, więc rysujemy go razem z okręgiem
        let span: Double = geo.street == nil ? 4000 : 900
        Map(initialPosition: .region(MKCoordinateRegion(center: geo.coordinate, latitudinalMeters: span, longitudinalMeters: span)),
            interactionModes: [.pan, .zoom]) {
            if geo.street == nil {
                MapCircle(center: geo.coordinate, radius: max(geo.radius ?? 0, 600))
                    .foregroundStyle(.blue.opacity(0.12))
                    .stroke(.blue, lineWidth: 1)
            }
            Annotation(offer.title, coordinate: geo.coordinate) { MapDot(offers: [offer]) }
                .annotationTitles(.hidden)
        }
    }
}
