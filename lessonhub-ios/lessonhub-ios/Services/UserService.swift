//
//  UserService.swift
//  lessonhub-ios
//
//  Created by Gemini on 11/8/25.
//

import Foundation

struct UserProfile: Codable {
    let id: String
    let name: String?
    let email: String?
    let image: String?
    let role: String
}

struct SessionData: Codable {
    let user: UserProfile?
}


class UserService {
    
    private let authBaseURL = URL(string: "\(Configuration.baseURL)/api/auth")!
    private let profileURL = URL(string: "\(Configuration.baseURL)/api/profile")!

    func getProfile() async throws -> UserProfile {
        let url = authBaseURL.appendingPathComponent("session")
        let (data, response) = try await URLSession.shared.data(from: url)

        guard let httpResponse = response as? HTTPURLResponse,
              (200...299).contains(httpResponse.statusCode) else {
            throw URLError(.badServerResponse)
        }

        let sessionData = try JSONDecoder().decode(SessionData.self, from: data)
        guard let user = sessionData.user else {
            throw URLError(.userAuthenticationRequired)
        }
        return user
    }
    
    func logout() async throws {
        defer { clearSessionCookies() }
        let url = authBaseURL.appendingPathComponent("signout")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Auth-Return-Redirect")
        
        let body: [String: Any] = [
            "csrfToken": try await AuthService().getCsrfToken(),
            "json": true
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse,
              (200...299).contains(httpResponse.statusCode) else {
            throw URLError(.badServerResponse)
        }
    }
    
    private func clearSessionCookies() {
        let jar = HTTPCookieStorage.shared
        for cookie in jar.cookies(for: authBaseURL) ?? [] {
            let name = cookie.name.replacingOccurrences(of: "__Secure-", with: "")
            if name == "authjs.session-token" || name.hasPrefix("authjs.session-token.") {
                jar.deleteCookie(cookie)
            }
        }
    }

    func getDetailedProfile() async throws -> ProfileUser {
        let (data, response) = try await URLSession.shared.data(from: profileURL)
        
        guard let httpResponse = response as? HTTPURLResponse,
              (200...299).contains(httpResponse.statusCode) else {
            throw URLError(.badServerResponse)
        }
        
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let details = try decoder.decode(ProfileDetailsResponse.self, from: data)
        return details.user
    }
}
