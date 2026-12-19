package com.unischedule.platform;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = "unischedule.local-services.enabled=false")
class PlatformServiceApplicationTests {

	@Test
	void contextLoads() {
	}

}
