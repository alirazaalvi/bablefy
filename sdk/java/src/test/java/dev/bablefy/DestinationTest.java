package dev.bablefy;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
class DestinationTest {
  @Test @EnabledIfEnvironmentVariable(named = "BABLEFY_DEPLOYMENT_MODE", matches = "self-hosted") void selfHostedRequiresExplicitDestination() {
    IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> Bablefy.builder().apiKey("lk_test").build());
    assertTrue(error.getMessage().contains("explicit destination"));
  }
  @Test @EnabledIfSystemProperty(named = "dcs.test.unselected", matches = "true") void hostedDefaultRequiresExplicitProfile() {
    IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> Bablefy.builder().apiKey("lk_test").build());
    assertTrue(error.getMessage().contains("explicit destination"));
  }
  @Test void rejectsUnsafeDestinations() {
    for (String url : new String[]{"http://remote.example", "https://user:secret@example.com"}) {
      IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> Bablefy.builder().apiKey("lk_test").baseUrl(url).build());
      assertTrue(!error.getMessage().contains("secret"));
    }
  }

}
