import Foundation
import ImageIO
import Vision

struct OCRBoundingBox: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct OCRLine: Encodable {
    let text: String
    let confidence: Double
    let boundingBox: OCRBoundingBox
}

struct OCRResponse: Encodable {
    let text: String
    let lines: [OCRLine]
}

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

guard CommandLine.arguments.count == 3 else {
    fail("Usage: page-dock-ocr <image-path> <language>")
}

let imageURL = URL(fileURLWithPath: CommandLine.arguments[1])
let languageMode = CommandLine.arguments[2]
let languages: [String]
switch languageMode {
case "zh-Hans": languages = ["zh-Hans"]
case "en-US": languages = ["en-US"]
case "mixed": languages = ["zh-Hans", "en-US"]
default: fail("Unsupported OCR language")
}

guard let imageSource = CGImageSourceCreateWithURL(imageURL as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(imageSource, 0, nil) else {
    fail("Could not decode OCR image")
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = languages

let handler = VNImageRequestHandler(cgImage: image, options: [:])
do {
    try handler.perform([request])
} catch {
    fail("Vision recognition failed: \(error.localizedDescription)")
}

let observations = (request.results ?? []).sorted {
    if abs($0.boundingBox.midY - $1.boundingBox.midY) < 0.012 {
        return $0.boundingBox.minX < $1.boundingBox.minX
    }
    return $0.boundingBox.midY > $1.boundingBox.midY
}

let lines = observations.compactMap { observation -> OCRLine? in
    guard let candidate = observation.topCandidates(1).first,
          !candidate.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        return nil
    }
    let box = observation.boundingBox
    return OCRLine(
        text: candidate.string,
        confidence: Double(candidate.confidence),
        boundingBox: OCRBoundingBox(
            x: Double(box.origin.x),
            y: Double(box.origin.y),
            width: Double(box.width),
            height: Double(box.height)
        )
    )
}

let response = OCRResponse(text: lines.map(\.text).joined(separator: "\n"), lines: lines)
do {
    let data = try JSONEncoder().encode(response)
    FileHandle.standardOutput.write(data)
} catch {
    fail("Could not encode OCR response: \(error.localizedDescription)")
}
