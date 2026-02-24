package com.example.demo.controller;

import java.util.List;
import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping
public class AuthController {
  @GetMapping("/api/health")
  public ResponseEntity<Map<String, Object>> health() {
    return ResponseEntity.ok(Map.of("ok", true, "service", "spring-demo", "time", java.time.Instant.now().toString(), "message", "hello"));
  }

  @GetMapping("/api/items")
  public ResponseEntity<Map<String, Object>> items() {
    return ResponseEntity.ok(Map.of("ok", true, "data", List.of(
      Map.of("id", 1, "title", "샘플 항목1"),
      Map.of("id", 2, "title", "샘플 항목2")
    )));
  }
}
