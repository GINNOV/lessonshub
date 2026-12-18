//
//  AuthService.swift
//  lessonhub-ios
//
//  Created by Gemini on 11/8/25.
//

import Foundation

// MARK: - Data Models

struct LoginRequest: Encodable {
    let email: String
    let password: String
    let csrfToken: String
    let callbackUrl: String = "/"
}

struct CsrfResponse: Codable {
    let csrfToken: String
}


private struct AuthRedirect: Decodable {
    let url: String
}

// MARK: - AuthService

class AuthService {
    
    private let baseURL = URL(string: "\(Configuration.baseURL)/api/auth")!

    func getCsrfToken() async throws -> String {
        let url = baseURL.appendingPathComponent("csrf")
        let (data, response) = try await URLSession.shared.data(from: url)

        guard let httpResponse = response as? HTTPURLResponse,
              (200...299).contains(httpResponse.statusCode) else {
            throw URLError(.badServerResponse)
        }

        let csrf = try JSONDecoder().decode(CsrfResponse.self, from: data)
        return csrf.csrfToken
    }

    func login(email: String, password: String) async throws {
        let csrfToken = try await getCsrfToken()
        
        let url = baseURL.appendingPathComponent("callback/credentials")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Auth-Return-Redirect")
        
        let loginRequest = LoginRequest(email: email, password: password, csrfToken: csrfToken)
        request.httpBody = try JSONEncoder().encode(loginRequest)

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let httpResponse = response as? HTTPURLResponse,
              (200...299).contains(httpResponse.statusCode) else {
            throw URLError(.badServerResponse)
        }

        let result = try JSONDecoder().decode(AuthRedirect.self, from: data)
        let redirect = URLComponents(string: result.url)
        guard let redirect, redirect.queryItems?.contains(where: { $0.name == "error" }) != true else {
            throw URLError(.userAuthenticationRequired)
        }

        _ = try await UserService().getProfile()
    }
}
